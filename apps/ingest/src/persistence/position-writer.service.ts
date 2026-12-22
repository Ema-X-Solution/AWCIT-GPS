import { Injectable } from '@nestjs/common';
import {
  AttributeValue,
  NormalizedPosition,
  identityAttributes,
  isUnverifiedFingerprint,
  isV2Fingerprint,
  positionFingerprint,
  positionFingerprintV2,
  previousPositionFingerprint,
  unverifiedIdentityBody,
  v1AttributeMap,
  storedIdentityAttributes,
  PRESERVED_ATTRIBUTES_KEY,
} from '@awcit/core';
import { Prisma } from '@awcit/db';
import { PrismaService } from './prisma.service';
import { KnownDevice } from './device-repo.service';
import { withStoreRetry } from './store-retry';
import { PrismaOutboxStore } from './prisma-outbox.store';
import { electronConfig } from '../electron/electron.config';
import { PrismaElectronOutboxStore } from '../electron/prisma-electron-outbox.store';

/** A record on its way to storage. */
export interface IngestRecord extends NormalizedPosition {
  /**
   * Identity of the record. Computed here from the device IMEI and the record's own content when the
   * caller does not supply one, so the device socket and the Traccar forward path key the same way.
   */
  fingerprint?: string;
  /** Traccar's own position id, set only when the record is replayed from Traccar's storage. */
  traccarPositionId?: bigint | null;
  /** Device time, when the protocol reports a different one from the fix time. */
  deviceTime?: Date;
  /** When Traccar stored the row, on the replay path. NULL on the device socket, which never had one. */
  serverTime?: Date | null;
}

/** A group of records prepared for one transaction: everything `writeGroups` needs. */
interface PreparedGroup {
  device: KnownDevice;
  // A statement is anything the transaction runs in order. Most are one Prisma query; the Electron
  // queue's is a read followed by an insert, which is a promise rather than a PrismaPromise.
  statements: Array<(tx: Prisma.TransactionClient) => Promise<unknown>>;
  fresh: IngestRecord[];
  receiptIndex: number;
  origin: 'live' | 'replay';
}

@Injectable()
export class PositionWriter {
  constructor(
    private readonly prisma: PrismaService,
    // Phase A: when the outbox is wired in, a batch that inserted rows also writes the work that
    // follows it - in the same transaction, so the ack never depends on that work having happened.
    private readonly outbox?: PrismaOutboxStore,
    // The Electron AVL queue, written by the same transaction for the same reason: a position that is
    // stored and not queued is a truck that silently disappears from the partner's map.
    private readonly electron?: PrismaElectronOutboxStore,
  ) {}

  /**
   * Stores records and returns how many rows were inserted and how many receipts were written.
   *
   * Duplicates are ignored, so a device resend, a forwarder retry and a replay of the same record
   * are all safe. The identity is the fingerprint; the database enforces it with `ON CONFLICT DO
   * NOTHING`, which is what makes two replays of the same record race safely. A forwarded
   * record also carries Traccar's position id, unique together with its time. The caller can tell how
   * many of its records were already known from `records.length - returned`.
   *
   * This path never writes an `unverified:v1` identity: that value says a historical row's time source
   * is unknown, and a record arriving now always knows its own times. A caller that hands one in is
   * refused rather than stored, because a write path that can produce one has stopped telling a proof
   * from an assumption.
   */
  async save(
    device: KnownDevice,
    records: IngestRecord[],
    origin: 'live' | 'replay' = 'live',
  ): Promise<{ inserted: number; receipts: number }> {
    if (records.length === 0) return { inserted: 0, receipts: 0 };
    this.assertVerified(records);
    const group = await this.prepare(device, records, origin);
    const [outcome] = await this.writeGroups([group]);
    return outcome;
  }

  /**
   * Writes several requests' records in one transaction, and answers per group.
   *
   * This is what the coalescer calls: the groups are prepared first (which is where the database reads
   * happen), then written together in a single commit. Preparation is still per group, so a device's
   * records keep their own order and a group's duplicates are merged exactly as they would be alone.
   */
  async saveBatch(
    groups: Array<{ device: KnownDevice; records: IngestRecord[]; origin: 'live' | 'replay' }>,
  ): Promise<Array<{ inserted: number; receipts: number }>> {
    if (groups.length === 0) return [];
    for (const group of groups) this.assertVerified(group.records);
    const prepared: PreparedGroup[] = [];
    for (const group of groups) prepared.push(await this.prepare(group.device, group.records, group.origin));
    return this.writeGroups(prepared);
  }

  /**
   * The one identity a write path may never create: an `unverified:v1` row is what the restore pass
   * writes when a historical row's time source is unknown, and a live or replayed record always knows
   * its own times. A path that can produce one has stopped telling a proof from an assumption.
   */
  private assertVerified(records: IngestRecord[]): void {
    for (const record of records) {
      if (isUnverifiedFingerprint(record.fingerprint)) {
        throw new Error(
          `refusing to store an unverified identity from a write path (${record.fingerprint}); unverified identities are created only by the restore pass`,
        );
      }
    }
  }

  /**
   * Everything a group's records need before a transaction opens.
   *
   * Kept apart from the write so several requests' records can share one transaction: phase B writes a
   * coalesced batch in a single commit, and a connection held for one commit instead of one per request
   * is the whole point. What it returns is everything that transaction needs and nothing it must look
   * up again.
   */
  private async prepare(
    device: KnownDevice,
    records: IngestRecord[],
    origin: 'live' | 'replay',
  ): Promise<PreparedGroup> {
    const { fresh: deduped, enrich } = await this.withoutLegacyDuplicates(device, records);
    // Two records in one batch that share an identity are one row. The second is dropped by the
    // conflict, so its sensors are merged into the first here, before the insert: a same-batch pair
    // never depends on a row that is not in the database yet.
    const fresh = mergeBatchAttributes(device, deduped);
    const proven = records.filter((r) => r.traccarPositionId !== null && r.traccarPositionId !== undefined);
    // The rows and their receipts go in one transaction, and the receipt is never written on its own.
    // A receipt says "we hold this Traccar position" and it is what authorises Traccar's retention to
    // delete its copy: written before the insert, or after an insert that failed, it would authorise the
    // deletion of the only copy there is.
    // One transaction for the rows, their receipts and the attribute merges. The merge is not a
    // follow-up: a crash between an insert and a merge would leave a row that lost its sensors with
    // nothing left to notice it, so both commit together or neither does.
    type Tx = Prisma.TransactionClient;
    // `Promise`, not `PrismaPromise`: the Electron queue statement reads the last queued event before
    // it inserts (the partner's rate rule), so it is an async function rather than a single query.
    const statements: Array<(tx: Tx) => Promise<unknown>> = [(tx) => tx.position.createMany({
      skipDuplicates: true,
      data: fresh.map((p) => ({
        deviceId: device.id,
        vehicleId: device.vehicleId,
        ts: p.timestamp,
        lat: p.latitude,
        lon: p.longitude,
        speedKmh: p.speedKmh,
        heading: p.heading,
        altitude: p.altitude,
        satellites: p.satellites,
        gpsValid: p.gpsValid,
        attributes: p.attributes as Prisma.InputJsonObject,
        fingerprint: p.fingerprint ?? positionFingerprintV2(identityV2(device, p)),
        // Both times, as the identity hashed them. The device time was hashed but never stored before
        // 0026, which is why a row with two different times could not be explained later.
        deviceTime: p.deviceTime ?? p.timestamp,
        traccarPositionId: p.traccarPositionId ?? null,
        // Which path wrote this row, and - for a live one - when the connection delivered it. The
        // column has a default, and a default is what a missing value silently becomes: a replayed
        // position stored as `live` is a device that never called, reported as connected.
        recordSource: origin,
        liveReceivedAt: origin === 'live' ? new Date() : null,
      })),
    })];
    let receiptIndex = -1;
    if (proven.length > 0) {
      receiptIndex = statements.length;
      // A duplicate is exactly the case the replay cursor cannot prove, so the ones this batch found
      // already stored are receipted as well: they are in this database, which is the claim.
      statements.push((tx) => tx.traccarReceipt.createMany({
        skipDuplicates: true,
        data: proven.map((r) => ({
          deviceId: device.id,
          traccarPositionId: r.traccarPositionId as bigint,
          fixtime: r.timestamp,
          servertime: r.serverTime ?? null,
        })),
      }));
    }
    // A record the socket delivered carries sensors the forward path never sees (odometer, battery
    // current, a digital input). When that record is a duplicate of a row already stored, its own
    // values would be lost, so the keys the row lacks are filled in, in the same transaction as the
    // insert. The row's existing values win: the merge adds evidence, it never rewrites it.
    // The partner queue is written here, in the same statement list as the rows themselves, so the
    // commit that stores a position is the commit that queues it. The insert joins the vehicle's group
    // on `electron_enabled`, which is where "a car in a group nobody switched on sends nothing" is
    // decided - in the database, once, rather than in every caller.
    if (this.electron && electronConfig.enabled) {
      const queued = fresh.map((p) => ({
        ts: p.timestamp,
        // The same identity the row is stored under, so a replay, a backfill and a live record are one
        // queued event instead of three.
        fingerprint: p.fingerprint ?? positionFingerprintV2(identityV2(device, p)),
        gpsValid: p.gpsValid,
        // The rate rule needs the vehicle's own state at this position: moving (speed or ignition) is
        // one event per 30 seconds, stationary and switched off is one per hour.
        speedKmh: p.speedKmh,
        ignition: p.attributes?.ignition === true,
      }));
      statements.push((tx) => this.electron!.enqueuePositions(tx, device, queued));
    }
    const enrichFrom = statements.length;
    for (const e of enrich) statements.push((tx) => this.mergeAttributes(tx, device, e.ts, e.fingerprint, e.attributes));
    // A record the live connection delivered that replay had already stored is a duplicate of a row
    // that exists - and that row still says replay. The device did connect, and the row is the only
    // place that fact can live: without this the live proof would be dropped precisely in the case
    // that needs it most, a device whose history was recovered before it called. The confirmation is
    // added, never the reverse: a replay of a row a device delivered leaves it live.
    if (origin === 'live') {
      for (const e of enrich) statements.push((tx) => this.markLive(tx, device, e.ts, e.fingerprint));
    }
    return { device, statements, fresh, receiptIndex, origin };
  }

  /**
   * Writes one or more prepared groups in a single transaction, and answers per group.
   *
   * The groups are written in the order they are given and their statements run in order inside the
   * transaction, so a device's records keep the sequence they were handed over in. One commit means one
   * connection held once, which is what the coalescer exists to buy. A failure throws for the whole
   * call: the caller refuses every request in the batch rather than reporting a store it did not make.
   */
  async writeGroups(groups: PreparedGroup[]): Promise<Array<{ inserted: number; receipts: number }>> {
    if (groups.length === 0) return [];
    return withStoreRetry(() => this.prisma.$transaction(async (tx) => {
      const outcomes: Array<{ inserted: number; receipts: number }> = [];
      for (const group of groups) {
        const results: unknown[] = [];
        for (const statement of group.statements) results.push(await statement(tx));
        for (const p of group.fresh) await this.upsertAndMerge(tx, group.device, p, group.origin);
        const receipts = group.receiptIndex >= 0
          ? ((results[group.receiptIndex] as { count?: number }).count ?? 0)
          : 0;
        const inserted = (results[0] as { count: number }).count;
        // Phase A: the work that follows these rows is written here, inside the same transaction, so
        // the ack that follows the commit can never promise work that was not committed with it.
        //
        // A replay writes work too. It used to be skipped, on the argument that replaying history must
        // not announce an old position as a live one - and that left replayed positions stored with no
        // state, no map update and no rules at all, which is worse: replay is the only path that
        // recovers a position the pipeline missed. The guards do the job the exclusion was doing:
        // `VehicleState.update` refuses to move the marker backwards, and the announce is suppressed
        // when the position is no longer the vehicle's current one.
        if (inserted > 0 && this.outbox && process.env.OUTBOX_ENABLED === '1') {
          // One job per position per kind, keyed by the position's own identity - never by its index in
          // the batch. A batch is whatever arrived in the same flush (Traccar forwards one record per
          // request), so a key that depends on the batch would either collide across batches or dedupe
          // nothing; the fingerprint is the same identity the position row is deduplicated by.
          const items = group.fresh.flatMap((p) => {
            const key = `${p.timestamp.toISOString()}:${p.fingerprint ?? positionFingerprintV2(identityV2(group.device, p))}`;
            const payload = {
              key,
              records: [{
                timestamp: p.timestamp.toISOString(),
                latitude: p.latitude,
                longitude: p.longitude,
                speedKmh: p.speedKmh,
                heading: p.heading ?? null,
                altitude: p.altitude ?? null,
                satellites: p.satellites ?? null,
                gpsValid: p.gpsValid,
                attributes: (p.attributes ?? {}) as Record<string, unknown>,
              }],
            } as Prisma.InputJsonObject;
            return (['state', 'notify', 'rules'] as const).map((kind) => ({
              deviceId: group.device.id,
              vehicleId: group.device.vehicleId ?? null,
              kind,
              payload,
              dedupeKey: key,
            }));
          });
          await this.outbox.enqueue(tx, items);
        }
        outcomes.push({ inserted, receipts });
      }
      return outcomes;
    }, { timeout: 30000, maxWait: 10_000 }));
  }

  /**
   * Store the record, or merge it into the row another writer stored first, in one statement.
   *
   * This is the case a plain insert cannot finish: the conflict says another writer holds this identity,
   * and a merge issued as a separate statement could run before that writer's insert commits, find no
   * row, and lose the sensors for good. An upsert waits on the other transaction's lock and then merges
   * the same row, so there is no window and no queue.
   */
  private upsertAndMerge(
    tx: Prisma.TransactionClient,
    device: KnownDevice,
    p: IngestRecord,
    origin: 'live' | 'replay' = 'live',
  ): Prisma.PrismaPromise<number> {
    const attributes = JSON.stringify(p.attributes);
    // Two keys identify a stored position: the content fingerprint, which is the table's primary
    // identity, and Traccar's own position id, which is the replay path's second key and its own
    // unique index. An INSERT ... ON CONFLICT can only name one of them, so a record that arrives
    // twice with the same Traccar id but a recomputed attribute (Traccar recomputes on read, so the
    // content hash moves) slips past the fingerprint target and hits the other index with 23505.
    //
    // So the insert names no target and never throws: DO NOTHING covers every unique index on the
    // table. When it stored nothing, the row is already there under one key or the other, and the
    // merge runs against it, exactly as the DO UPDATE did. The merge never touches a row this call
    // inserted - a fresh v1 row must keep its own map, not have it wrapped under the preserved key.
    return tx.$executeRaw`
      WITH ins AS (
        INSERT INTO positions (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites,
                               gps_valid, attributes, fingerprint, device_time, traccar_position_id, record_source,
                               live_received_at)
        VALUES (${device.id}::uuid, ${device.vehicleId}::uuid, ${p.timestamp}, ${p.latitude}, ${p.longitude},
                ${p.speedKmh}, ${p.heading}, ${p.altitude}, ${p.satellites}, ${p.gpsValid},
                ${attributes}::jsonb, ${p.fingerprint ?? positionFingerprintV2(identityV2(device, p))},
                ${p.deviceTime ?? p.timestamp}, ${p.traccarPositionId ?? null}, ${origin},
                ${origin === 'live' ? new Date() : null})
        ON CONFLICT DO NOTHING
        RETURNING 1
      ), upd AS (
        UPDATE positions p
           SET record_source = CASE
                                 WHEN p.record_source = 'live' OR ${origin} = 'live' THEN 'live'
                                 WHEN p.record_source = 'replay' OR ${origin} = 'replay' THEN 'replay'
                                 ELSE p.record_source
                               END,
               live_received_at = COALESCE(p.live_received_at, ${origin === 'live' ? new Date() : null}),
               attributes = ${attributes}::jsonb || p.attributes
                            || CASE WHEN p.attributes ? ${PRESERVED_ATTRIBUTES_KEY}::text
                                    THEN '{}'::jsonb
                                    WHEN p.fingerprint LIKE 'v2:%'
                                      OR p.fingerprint LIKE 'unverified:%'
                                    THEN '{}'::jsonb
                                    ELSE jsonb_build_object(${PRESERVED_ATTRIBUTES_KEY}::text, p.attributes) END
         WHERE p.device_id = ${device.id}::uuid
           AND p.ts = ${p.timestamp}
           AND (p.fingerprint = ${p.fingerprint ?? positionFingerprintV2(identityV2(device, p))}
                OR (${p.traccarPositionId ?? null}::bigint IS NOT NULL
                    AND p.traccar_position_id = ${p.traccarPositionId ?? null}::bigint))
           AND NOT EXISTS (SELECT 1 FROM ins)
        RETURNING 1
      )
      SELECT (SELECT count(*) FROM ins)::int`;
  }

  /**
   * Add the attribute keys a stored row lacks, and keep the map its own hash was built from.
   *
   * The stored side wins every key both carry, so a merge adds evidence and never rewrites it. The
   * first merge also keeps the row's original map under `v1Attributes`, because a v1 hash was built
   * over that map: without the copy the row could no longer prove its own identity and a resend would
   * be stored a second time. The key is outside the identity's attribute list, so a v2 identity is
   * unaffected, and the stored fingerprint is never rewritten.
   */
  private mergeAttributes(
    db: Prisma.TransactionClient | PrismaService,
    device: KnownDevice,
    ts: Date,
    fingerprint: string,
    attributes: Record<string, AttributeValue>,
  ): Prisma.PrismaPromise<number> {
    return db.$executeRaw`
      UPDATE positions
         SET attributes = ${JSON.stringify(attributes)}::jsonb || attributes
                          || CASE WHEN attributes ? ${PRESERVED_ATTRIBUTES_KEY}::text
                                  THEN '{}'::jsonb
                                  WHEN fingerprint LIKE 'v2:%' OR fingerprint LIKE 'unverified:%'
                                  THEN '{}'::jsonb
                                  ELSE jsonb_build_object(${PRESERVED_ATTRIBUTES_KEY}::text, attributes) END
       WHERE device_id = ${device.id}::uuid AND ts = ${ts} AND fingerprint = ${fingerprint}`;
  }

  /**
   * Records that a live connection delivered a row replay had already stored.
   *
   * `live_received_at` keeps the first moment a live connection proved the row, so a second
   * confirmation cannot move it; `received_at` is left alone, because the row did arrive when it
   * arrived and a later confirmation is not a new arrival.
   */
  private markLive(
    db: Prisma.TransactionClient,
    device: KnownDevice,
    ts: Date,
    fingerprint: string,
  ): Prisma.PrismaPromise<number> {
    return db.$executeRaw`
      UPDATE positions
         SET record_source = 'live',
             live_received_at = COALESCE(live_received_at, ${new Date()})
       WHERE device_id = ${device.id}::uuid AND ts = ${ts} AND fingerprint = ${fingerprint}`;
  }

  /** One indexed batch lookup for both historical encodings. */
  private async withoutLegacyDuplicates(
    device: KnownDevice,
    records: IngestRecord[],
  ): Promise<{
    fresh: IngestRecord[];
    enrich: Array<{ ts: Date; fingerprint: string; attributes: Record<string, AttributeValue> }>;
  }> {
    const legacy = await this.prisma.position.findMany({
      where: { deviceId: device.id, ts: { in: records.map((r) => r.timestamp) } },
      select: {
        fingerprint: true, ts: true, deviceTime: true, lat: true, lon: true, speedKmh: true,
        gpsValid: true, attributes: true,
      },
    });
    const enrich: Array<{ ts: Date; fingerprint: string; attributes: Record<string, AttributeValue> }> = [];
    if (legacy.length === 0) return { fresh: records, enrich };
    const byTime = new Map<number, typeof legacy>();
    for (const row of legacy) {
      const time = row.ts.getTime();
      const group = byTime.get(time);
      if (group) group.push(row);
      else byTime.set(time, [row]);
    }
    const fresh = records.filter((record) => {
      const group = byTime.get(record.timestamp.getTime());
      if (!group) return true;
      let arrivingV2: string | undefined;
      let arrivingV1Seven: string | undefined;
      let arrivingV1Six: string | undefined;
      // The record arrives with the identity the forward path computed from the same rule; recomputing
      // it here would only be a second chance to disagree with it. Anything that does not carry a v2
      // identity (the socket path, older callers) is keyed from its own content.
      const v2 = () =>
        (arrivingV2 ??=
          isV2Fingerprint(record.fingerprint) ? record.fingerprint! : positionFingerprintV2(identityV2(device, record)));
      // v1 hashed every attribute the record carried, so it is rebuilt from the full map - not from the
      // identity projection. Passing the projection here would compute a hash no v1 row was ever
      // written with, and every old row would stop recognising the record it holds.
      const v1Seven = () => (arrivingV1Seven ??= positionFingerprint(identityV1(device, record)));
      const v1Six = () => (arrivingV1Six ??= previousPositionFingerprint(identityV1(device, record)));
      const matched = group.find((row) => {
        // A v2 row is decided by its own identity alone. That hash already covers the times, the
        // position, the speed, the fix and the identity attributes, so comparing the two hashes is the
        // whole comparison - and it is the only one that can read a row written before the identity
        // inputs were recorded, where the stored map holds a battery level the identity never had.
        if (isV2Fingerprint(row.fingerprint)) return row.fingerprint === v2();
        // An unverified row assumed a device time it never recorded. A record that arrives with the
        // same content may carry a different one, and the two cannot be told apart from what is
        // stored, so the record is kept: the row is only a duplicate when the arriving record proves
        // the assumption the row made, which is when its own identity equals the row's body. The body
        // may be a v1 hash (written before v2) or a v2 one, so both are checked.
        if (isUnverifiedFingerprint(row.fingerprint)) {
          const body = unverifiedIdentityBody(row.fingerprint);
          if (body === v2()) return true;
          // A v1 body does not cover the fix: the same position can be stored as valid by one record and
          // invalid by another, and a v1 hash cannot tell them apart. The record is only the row when the
          // fix agrees, so an invalid record is not swallowed by a valid row (or the reverse).
          if (body === v1Seven()) return row.gpsValid === record.gpsValid;
          return false;
        }
        // A six-place digest alone cannot distinguish adjacent fixes, so the older rows are compared on
        // content before their hash is trusted.
        if (!sameContent(row, record)) return false;
        if (row.fingerprint === 'legacy') return true;
        // A row written before v2, by either path. Two ways to prove it is this record: its own
        // content reconstructs its own hash (a v1 row of exactly this content, whichever attributes
        // that path used), or the arriving record reconstructs it (same path, same attribute set).
        //
        // The self-rebuild proves what the row is, not what arrived: the row's hash was built from the
        // row's own device time, so a record that carries a different one is a different record even
        // when everything else matches. Without this guard a v1 row swallowed a record whose device
        // time had moved, and the receipt written for the excluded record told retention it could
        // delete Traccar's copy of a record we do not hold.
        if (v1HashesOfRow(device, row).includes(row.fingerprint)) {
          return (row.deviceTime ?? row.ts).getTime() === (record.deviceTime ?? record.timestamp).getTime();
        }
        return row.fingerprint === v1Seven() || row.fingerprint === v1Six();
      });
      if (!matched) return true;
      const extra = missingAttributes(matched.attributes, record.attributes);
      if (extra) enrich.push({ ts: matched.ts, fingerprint: matched.fingerprint, attributes: extra });
      return false;
    });
    return { fresh, enrich };
  }
}

/**
 * True when a stored row and an incoming record describe the same moment of the same vehicle.
 *
 * Only the attributes the identity itself uses are compared. Comparing every attribute made a row
 * written by the device socket (raw `io_*` keys, `eventIoId`) look different from the same record
 * forwarded by Traccar (readable names, `gsmSignal`), so the duplicate check missed exactly the
 * duplicate the fingerprint check was already missing.
 */
function sameContent(
  row: { lat: number; lon: number; speedKmh: number; gpsValid: boolean; attributes: unknown },
  record: IngestRecord,
): boolean {
  if (row.lat.toFixed(7) !== record.latitude.toFixed(7)) return false;
  if (row.lon.toFixed(7) !== record.longitude.toFixed(7)) return false;
  if (row.speedKmh.toFixed(3) !== record.speedKmh.toFixed(3)) return false;
  // A v1 hash never carried the fix, so a row written before v2 cannot prove it either. Comparing it
  // here is what stops a valid record being swallowed by an invalid row at the same instant, which is
  // the case a v1 row could not tell apart on its own.
  if (row.gpsValid !== record.gpsValid) return false;
  // The row's identity inputs, not every attribute it stores. A GT06 row carries a battery level that
  // came from Traccar's own `batteryLevel` and was never part of its identity; reading the flat map
  // here made the same record look different and stored it a second time.
  const stored = identityAttributes(storedIdentityAttributes((row.attributes ?? {}) as Record<string, AttributeValue>));
  return stored === identityAttributes(storedIdentityAttributes(record.attributes));
}

function identityFields(device: KnownDevice, record: IngestRecord) {
  return {
    imei: device.imei,
    deviceTime: record.deviceTime ?? record.timestamp,
    fixTime: record.timestamp,
    latitude: record.latitude,
    longitude: record.longitude,
    speedKmh: record.speedKmh,
    gpsValid: record.gpsValid,
  };
}

/** The v2 identity inputs: the attributes the identity hashes, never the whole map. */
function identityV2(device: KnownDevice, record: IngestRecord) {
  return { ...identityFields(device, record), attributes: storedIdentityAttributes(record.attributes) };
}

/** The v1 identity inputs: every attribute the record carried, which is what v1 hashed. */
function identityV1(device: KnownDevice, record: IngestRecord) {
  return { ...identityFields(device, record), attributes: record.attributes };
}

/**
 * The v1 hashes a stored row would carry, rebuilt from the row's own content.
 *
 * A row written before v2 hashed every attribute, and the two ingest paths did not use the same
 * attribute names. Rebuilding from the row's own attributes is therefore the only way to recognise a
 * v1 row from the other path: the arriving record cannot reproduce that hash, but the row can.
 */
function v1HashesOfRow(
  device: KnownDevice,
  row: { ts: Date; deviceTime: Date | null; lat: number; lon: number; speedKmh: number; attributes: unknown },
): string[] {
  const asStored = {
    imei: device.imei,
    deviceTime: row.deviceTime ?? row.ts,
    fixTime: row.ts,
    latitude: row.lat,
    longitude: row.lon,
    speedKmh: row.speedKmh,
    // The map the row's hash was built from, which enrichment preserves: without it an enriched row
    // could not reconstruct its own identity and a resend would be stored a second time.
    attributes: v1AttributeMap((row.attributes ?? {}) as Record<string, AttributeValue>),
  };
  return [positionFingerprint(asStored), previousPositionFingerprint(asStored)];
}

/**
 * The attribute keys the arriving record has and the stored row does not.
 *
 * Only the missing ones: a key both carry keeps the value the row already holds, so a merge can add
 * evidence but never rewrite it. Returns null when there is nothing to add.
 */
function missingAttributes(
  stored: unknown,
  incoming: Record<string, AttributeValue> | undefined,
): Record<string, AttributeValue> | null {
  if (!incoming) return null;
  const have = (stored ?? {}) as Record<string, AttributeValue>;
  const extra: Record<string, AttributeValue> = {};
  for (const [key, value] of Object.entries(incoming)) {
    if (!(key in have) && value !== null && value !== undefined) extra[key] = value;
  }
  return Object.keys(extra).length > 0 ? extra : null;
}

/**
 * Merge the sensors of same-batch records that share one identity.
 *
 * The insert keeps the first and the conflict drops the rest, so a second record's own attribute keys
 * are copied into the first when it lacks them. Values the first already holds are kept.
 */
function mergeBatchAttributes(device: KnownDevice, records: IngestRecord[]): IngestRecord[] {
  const out: IngestRecord[] = [];
  const at = new Map<string, number>();
  for (const record of records) {
    const key = `${record.timestamp.getTime()}|${record.fingerprint ?? positionFingerprintV2(identityV2(device, record))}`;
    const seen = at.get(key);
    if (seen === undefined) {
      at.set(key, out.length);
      out.push(record);
      continue;
    }
    const extra = missingAttributes(out[seen].attributes, record.attributes);
    if (extra) out[seen] = { ...out[seen], attributes: { ...out[seen].attributes, ...extra } };
  }
  return out;
}

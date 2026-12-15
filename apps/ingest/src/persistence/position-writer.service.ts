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
} from '@awcit/core';
import { Prisma } from '@awcit/db';
import { PrismaService } from './prisma.service';
import { KnownDevice } from './device-repo.service';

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

@Injectable()
export class PositionWriter {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Stores records and returns how many rows were inserted.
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
  async save(device: KnownDevice, records: IngestRecord[]): Promise<number> {
    if (records.length === 0) return 0;
    for (const record of records) {
      if (isUnverifiedFingerprint(record.fingerprint)) {
        throw new Error(
          `refusing to store an unverified identity from a write path (${record.fingerprint}); unverified identities are created only by the restore pass`,
        );
      }
    }
    const { fresh, enrich } = await this.withoutLegacyDuplicates(device, records);
    const proven = records.filter((r) => r.traccarPositionId !== null && r.traccarPositionId !== undefined);
    // The rows and their receipts go in one transaction, and the receipt is never written on its own.
    // A receipt says "we hold this Traccar position" and it is what authorises Traccar's retention to
    // delete its copy: written before the insert, or after an insert that failed, it would authorise the
    // deletion of the only copy there is.
    const statements: Prisma.PrismaPromise<{ count: number }>[] = [this.prisma.position.createMany({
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
        fingerprint: p.fingerprint ?? positionFingerprintV2(identity(device, p)),
        // Both times, as the identity hashed them. The device time was hashed but never stored before
        // 0026, which is why a row with two different times could not be explained later.
        deviceTime: p.deviceTime ?? p.timestamp,
        traccarPositionId: p.traccarPositionId ?? null,
      })),
    })];
    if (proven.length > 0) {
      // A duplicate is exactly the case the replay cursor cannot prove, so the ones this batch found
      // already stored are receipted as well: they are in this database, which is the claim.
      statements.push(this.prisma.traccarReceipt.createMany({
        skipDuplicates: true,
        data: proven.map((r) => ({
          deviceId: device.id,
          traccarPositionId: r.traccarPositionId as bigint,
          fixtime: r.timestamp,
          servertime: r.serverTime ?? null,
        })),
      }));
    }
    const [inserted] = await this.prisma.$transaction(statements);
    // A record the socket delivered carries sensors the forward path never sees (odometer, battery
    // current, a digital input). When that record is a duplicate of a row already stored, its own
    // values would be lost, so the keys the row lacks are filled in. The row's existing values win:
    // the merge never overwrites what is already evidence.
    if (enrich.length > 0) await this.enrichAttributes(device, enrich);
    return inserted.count;
  }

  /** Fill attribute keys a stored row lacks, in one transaction, without touching the ones it has. */
  private async enrichAttributes(
    device: KnownDevice,
    enrich: Array<{ ts: Date; fingerprint: string; attributes: Record<string, AttributeValue> }>,
  ): Promise<void> {
    await this.prisma.$transaction(enrich.map((e) => this.prisma.$executeRaw`
      UPDATE positions SET attributes = ${JSON.stringify(e.attributes)}::jsonb || attributes
       WHERE device_id = ${device.id}::uuid AND ts = ${e.ts} AND fingerprint = ${e.fingerprint}`));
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
      select: { fingerprint: true, ts: true, deviceTime: true, lat: true, lon: true, speedKmh: true, attributes: true },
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
      const v2 = () => (arrivingV2 ??= positionFingerprintV2(identity(device, record)));
      const v1Seven = () => (arrivingV1Seven ??= positionFingerprint(identity(device, record)));
      const v1Six = () => (arrivingV1Six ??= previousPositionFingerprint(identity(device, record)));
      const matched = group.find((row) => {
        // A six-place digest alone cannot distinguish adjacent fixes.
        if (!sameContent(row, record)) return false;
        if (row.fingerprint === 'legacy') return true;
        // A row that already holds a v2 identity is compared with the rule that wrote it.
        if (isV2Fingerprint(row.fingerprint)) return row.fingerprint === v2();
        // An unverified row assumed a device time it never recorded. A record that arrives with the
        // same content may carry a different one, and the two cannot be told apart from what is
        // stored, so the record is kept: the row is only a duplicate when the arriving record proves
        // the assumption the row made, which is when its own identity equals the row's body. The body
        // may be a v1 hash (written before v2) or a v2 one, so both are checked.
        if (isUnverifiedFingerprint(row.fingerprint)) {
          const body = unverifiedIdentityBody(row.fingerprint);
          return body === v2() || body === v1Seven();
        }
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
  row: { lat: number; lon: number; speedKmh: number; attributes: unknown },
  record: IngestRecord,
): boolean {
  if (row.lat.toFixed(7) !== record.latitude.toFixed(7)) return false;
  if (row.lon.toFixed(7) !== record.longitude.toFixed(7)) return false;
  if (row.speedKmh.toFixed(3) !== record.speedKmh.toFixed(3)) return false;
  const stored = identityAttributes((row.attributes ?? {}) as Record<string, AttributeValue>);
  return stored === identityAttributes(record.attributes);
}

function identity(device: KnownDevice, record: IngestRecord) {
  return {
    imei: device.imei,
    deviceTime: record.deviceTime ?? record.timestamp,
    fixTime: record.timestamp,
    latitude: record.latitude,
    longitude: record.longitude,
    speedKmh: record.speedKmh,
    gpsValid: record.gpsValid,
    attributes: record.attributes,
  };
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
    attributes: (row.attributes ?? {}) as Record<string, AttributeValue>,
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

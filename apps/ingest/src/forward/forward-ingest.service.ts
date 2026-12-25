import { Injectable, Logger } from '@nestjs/common';
import { NormalizedPosition } from '@awcit/core';
import { DeviceRepo, KnownDevice } from '../persistence/device-repo.service';
import { Notifier } from '../persistence/notifier.service';
import { IngestRecord, PositionWriter } from '../persistence/position-writer.service';
import { VehicleState } from '../persistence/vehicle-state.service';
import { VehicleProcessor } from '../processing/vehicle-processor.service';
import { isSaneRecord } from '../processing/record-guard';
import { routeAllows, routeEnforcementEnabled } from './routing';
import { protocolEnforcementEnabled, protocolVerdict } from './protocol-check';
import { ProtocolStatus } from '../persistence/protocol-status.service';
import { ForwardRecord } from './traccar-payload';
import { WriteCoalescer } from '../persistence/write-coalescer';
import { forwardConfig } from './forward.config';
import { DeadLetters } from '../persistence/dead-letter.service';
import { deviceAuthMode, deviceAuthVerdict } from './device-auth';

/** One request's records, waiting with others for a single commit. */
interface PendingWrite {
  device: KnownDevice;
  records: IngestRecord[];
  origin: RecordOrigin;
}

/**
 * Which path wrote a record: a live device connection, or a replay of Traccar's stored history.
 *
 * The times cannot tell the two apart - a replayed position two minutes old and a live device
 * reporting now are identical in every column - so the writer stores this instead of guessing.
 */
export type RecordOrigin = 'live' | 'replay';

/** How many batches the percentiles are computed over. */
const TIMING_SAMPLE_LIMIT = 2000;

const percentile = (values: number[], p: number): number => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
};

export interface ForwardTimings {
  /** Resolving the identifier to a device row. */
  lookupMs: number;
  /** Writing the positions and their receipts. */
  storeMs: number;
  /** The vehicle update, the rules and the alerts that follow a stored record. */
  publishMs: number;
  /** The whole call, as the listener sees it. */
  totalMs: number;
}

export interface ForwardOutcome {
  /** Records the caller handed over. */
  received: number;
  /**
   * Where the batch's time went. The listener answers only after this resolves, so without a
   * breakdown a slow forward says "the receiver is slow" and names no stage: device lookup,
   * persistence, and the publish that runs the vehicle update, rules and alerts are three different
   * costs with three different fixes.
   */
  timings?: ForwardTimings;
  /** New rows in `positions`. */
  stored: number;
  /** Records the database already had: same content, same device and time, or same Traccar id. */
  duplicate: number;
  /**
   * Receipts actually written, from the insert's own result. Not "records sent": a record the pipeline
   * refused writes none, and a receipt another writer already wrote is skipped by the unique index.
   */
  receipts: number;
  /**
   * Records that were not stored and never will be: unregistered device, disabled device, bad values,
   * a device whose row says it is decoded by us rather than by Traccar, or a record whose identifier
   * contradicts the one this device was paired with.
   * One entry per reason per device, with how many records it covers, so a caller can account for
   * every record it handed over rather than counting reasons.
   */
  rejected: Array<{
    identifier: string;
    reason:
      | 'unregistered'
      | 'disabled'
      | 'invalid'
      | 'wrong-route'
      | 'identifier-mismatch'
      | 'traccar-conflict'
      | 'traccar-id-varies'
      | 'binding-changed'
      | 'protocol-mismatch'
      | 'protocol-suspended'
      | 'device-auth';
    records: number;
  }>;
  /**
   * Devices whose Traccar id was replaced by the one the forwarder reported. Not a rejection: the
   * identifier matched, so this id is that device's. Counted because an id that moves means Traccar
   * was reinstalled or the device was edited there, and that is worth seeing rather than assuming.
   */
  traccarIdChanged: number;
  /**
   * Records whose protocol Traccar reported differs from the protocol the device was registered as.
   * Counted whether or not enforcement refused them, so a flag that is off still shows the size of
   * what it would refuse.
   */
  protocolMismatch: number;
  /** Records that named no protocol at all. Stored, and counted so a silent forwarder change shows. */
  protocolUnknown: number;
}

/**
 * Writes forwarded positions through the same pipeline the device socket uses: store, update the
 * vehicle's latest state, tell the dashboard, then run trips and alerts. The rules never block the
 * response, exactly as they never block a device acknowledgement: the data is already stored.
 */
@Injectable()
export class ForwardIngest {
  private readonly log = new Logger(ForwardIngest.name);
  private readonly writes: WriteCoalescer<PendingWrite, { inserted: number; receipts: number }>;
  /**
   * Running totals since the process started. The load tests read them before and after a scenario to
   * tell a duplicate from a loss, and an operator can read them to see whether the forwarder is
   * delivering at all. Counters only: no ids, no coordinates, nothing that identifies a vehicle.
   */
  /** Bounded sample of stage durations, so a percentile never grows the heap without limit. */
  private readonly timingSamples: ForwardTimings[] = [];

  private readonly totals = {
    batches: 0,
    received: 0,
    stored: 0,
    duplicate: 0,
    rejected: 0,
    traccarIdChanged: 0,
    receipts: 0,
    protocolMismatch: 0,
    protocolUnknown: 0,
  };
  /** Rejections by reason since the process started: the 200 ACK must still be countable. */
  private readonly rejectedByReason = new Map<string, number>();
  /** Records that would fail device auth while REQUIRE_DEVICE_AUTH=audit (accepted, but counted). */
  private deviceAuthAuditFailures = 0;

  constructor(
    private readonly devices: DeviceRepo,
    private readonly writer: PositionWriter,
    private readonly state: VehicleState,
    private readonly notifier: Notifier,
    private readonly processor: VehicleProcessor,
    private readonly protocols: ProtocolStatus,
    // Optional so unit tests can build the service without a database; in the app module it is
    // always provided, and every rejection below is dead-lettered through it.
    private readonly deadLetters?: DeadLetters,
  ) {
    // Phase B: the records of several requests are written in one transaction. The window and the
    // ceilings come from the deployment's configuration, because the right values depend on how many
    // devices a deployment carries and how fast its database answers.
    const { coalesce } = forwardConfig();
    this.writes = new WriteCoalescer<PendingWrite, { inserted: number; receipts: number }>(
      (items) => this.writer.saveBatch(items.map((i) => ({ device: i.device, records: i.records, origin: i.origin }))),
      {
        windowMs: coalesce.windowMs,
        maxBatch: coalesce.maxBatch,
        maxQueue: coalesce.maxQueue,
        maxConcurrent: coalesce.maxConcurrent,
        isolateOnError: true,
        log: (message, err) => this.log.warn(`${message}: ${(err as Error).message}`),
      },
    );
  }

  /**
   * One rejection, accounted for three ways: the outcome the caller reads, the by-reason counter
   * in the metrics, and a dead-letter row holding the refused payload. The acknowledgement stays
   * 200 (see the listener), so this is what keeps it from being a silent drop.
   */
  private async reject(
    outcome: ForwardOutcome,
    origin: RecordOrigin,
    identifier: string,
    reason: ForwardOutcome['rejected'][number]['reason'],
    records: ForwardRecord[],
  ): Promise<void> {
    outcome.rejected.push({ identifier, reason, records: records.length });
    this.rejectedByReason.set(reason, (this.rejectedByReason.get(reason) ?? 0) + records.length);
    await this.deadLetters?.record(records.map((r) => ({
      source: origin === 'replay' ? 'replay' : 'forward',
      identifier,
      reason,
      payload: {
        identifier: r.identifier,
        fingerprint: r.fingerprint,
        traccarPositionId: r.traccarPositionId?.toString() ?? null,
        traccarDeviceId: r.traccarDeviceId,
        reportedProtocol: r.reportedProtocol ?? null,
        deviceTime: r.deviceTime?.toISOString() ?? null,
        serverTime: r.serverTime?.toISOString() ?? null,
        position: r.position,
      },
    })));
  }

  /** The queue the forward path waits in, and its measured waits. */
  queueStats() {
    return this.writes.stats();
  }

  async ingest(records: ForwardRecord[], origin: RecordOrigin = 'live'): Promise<ForwardOutcome> {
    const outcome: ForwardOutcome = {
      received: records.length,
      stored: 0,
      duplicate: 0,
      receipts: 0,
      rejected: [],
      traccarIdChanged: 0,
      protocolMismatch: 0,
      protocolUnknown: 0,
    };
    this.totals.batches++;
    this.totals.received += records.length;
    const startedAt = performance.now();
    let lookupMs = 0;
    let storeMs = 0;
    let publishMs = 0;

    const byIdentifier = new Map<string, ForwardRecord[]>();
    for (const record of records) {
      const list = byIdentifier.get(record.identifier);
      if (list) list.push(record);
      else byIdentifier.set(record.identifier, [record]);
    }

    for (const [identifier, group] of byIdentifier) {
      // Matched against every identifier the device answers to, not against the IMEI column alone:
      // a gateway tracker may be registered under a serial, and a corrected identifier must still
      // find the row it belongs to.
      const lookupStarted = performance.now();
      const device = await this.devices.findByIdentifier(identifier);
      lookupMs += performance.now() - lookupStarted;
      if (!device) {
        // Never retried: a device has to be registered in our own database before its data counts.
        await this.reject(outcome, origin, identifier, 'unregistered', group);
        continue;
      }
      if (!device.enabled) {
        await this.reject(outcome, origin, identifier, 'disabled', group);
        continue;
      }
      // Optional per-device authentication (REQUIRE_DEVICE_AUTH, off by default - existing devices
      // are unaffected until an operator provisions secrets and turns it on). In audit mode a
      // failing record is counted and logged but accepted, so the fleet can be provisioned
      // against real traffic before enforcement starts refusing anything.
      const authMode = deviceAuthMode();
      if (authMode !== 'off') {
        const failing = group.filter((r) => deviceAuthVerdict(device.authSecretHash, r.deviceAuth) !== 'ok');
        if (failing.length > 0) {
          const verdict = deviceAuthVerdict(device.authSecretHash, failing[0].deviceAuth);
          if (authMode === 'audit') {
            this.deviceAuthAuditFailures += failing.length;
            this.log.warn(
              `Device auth audit: ${failing.length} record(s) from ${identifier} would be refused (${verdict})`,
            );
          } else {
            this.log.warn(`Refused ${failing.length} forwarded record(s) from ${identifier}: device auth ${verdict}`);
            await this.reject(outcome, origin, identifier, 'device-auth', failing);
            const passing = group.filter((r) => !failing.includes(r));
            if (passing.length === 0) continue;
            group.splice(0, group.length, ...passing);
          }
        }
      }
      // The operator's switch: a suspended protocol does not receive live records, whatever Traccar
      // forwarded. The refusal is counted and named, so a forwarder sending into a switched-off
      // protocol is a number in the log rather than a silent write.
      // Fresh, not cached: a request that arrives after the switch has been written must be refused,
      // and a two-second window is exactly the window a reviewer would find.
      const permission = await this.protocols.isActive(device.protocol, { fresh: true });
      if (!permission.active) {
        this.log.warn(
          `Refused ${group.length} forwarded record(s) from ${identifier}: protocol "${device.protocol}" is suspended` +
            (permission.reason ? ` (${permission.reason})` : ''),
        );
        await this.reject(outcome, origin, identifier, 'protocol-suspended', group);
        continue;
      }
      if (routeEnforcementEnabled() && !routeAllows(device.route, 'gateway')) {
        // This device is ours to decode. Traccar holding a copy of it means two decoders are reading
        // one device, which is the state routing exists to end - not something to store twice.
        this.log.warn(`Refused ${group.length} forwarded record(s) from ${identifier}: device route is ${device.route}, not gateway`);
        await this.reject(outcome, origin, identifier, 'wrong-route', group);
        continue;
      }
      // Which protocol Traccar says it decoded, against the one this device was registered as. A
      // mismatch means a record is being written for a vehicle under a decoder nobody chose, and it
      // is invisible afterwards: a position carries no protocol of its own.
      //
      // Decided per record, never per batch. A batch is whatever arrived in one page: one replay
      // window or one forwarder retry can hold a device's good records next to a record that came
      // from somewhere else. Judging the batch as a unit meant one bad record refused its neighbours
      // too, which is a refused position with no receipt for a device that did nothing wrong.
      const enforce = protocolEnforcementEnabled();
      const verdicts = group.map((r) => protocolVerdict(device.protocol, r.reportedProtocol));
      const refused: ForwardRecord[] = [];
      const accepted: ForwardRecord[] = [];
      group.forEach((r, i) => {
        const verdict = verdicts[i];
        if (verdict === 'absent') {
          // Not a mismatch, a missing fact: stored, and counted so the day a forwarder stops sending
          // it is a number someone can see rather than a silence.
          outcome.protocolUnknown += 1;
          this.totals.protocolUnknown += 1;
          accepted.push(r);
        } else if (verdict === 'match') {
          accepted.push(r);
        } else {
          outcome.protocolMismatch += 1;
          this.totals.protocolMismatch += 1;
          (enforce ? refused : accepted).push(r);
        }
      });
      if (refused.length > 0) {
        const named = [...new Set(refused.map((r) => r.reportedProtocol ?? ''))].join(', ');
        this.log.error(
          `Refused ${refused.length} forwarded record(s) from ${identifier}: registered as "${device.protocol}", the record says "${named}"; ` +
            `${accepted.length} record(s) in the same batch were kept`,
        );
        await this.reject(outcome, origin, identifier, 'protocol-mismatch', refused);
      }
      if (accepted.length === 0) continue;

      if (device.traccarUniqueId && device.traccarUniqueId !== identifier) {
        // The device was paired with a different Traccar identifier than the one this record arrived
        // under. One of the two is wrong, and storing it would put a vehicle's positions on whichever
        // device the row happens to name. Refused, and loud, until someone resolves the pairing.
        this.log.error(
          `Refused ${accepted.length} forwarded record(s) from ${identifier}: the device is paired with Traccar identifier ${device.traccarUniqueId}`,
        );
        await this.reject(outcome, origin, identifier, 'identifier-mismatch', accepted);
        continue;
      }

      // Checked record by record, not through sanitizeRecords: two records can share a timestamp and
      // the ones that survive have to keep their own fingerprint.
      const sane = accepted.filter((r) => isSaneRecord(r.position));
      if (sane.length < accepted.length) {
        await this.reject(outcome, origin, identifier, 'invalid', accepted.filter((r) => !isSaneRecord(r.position)));
        this.log.warn(`Dropped ${accepted.length - sane.length} forwarded record(s) outside the allowed time or position range from ${identifier}`);
      }
      if (sane.length === 0) continue;

      // Traccar's id for this device comes with every forwarded record; keeping it, next to the
      // identifier it arrived with, is what lets the replay job ask for this device's positions later
      // and what makes the mapping checkable afterwards.
      //
      // Every record in the batch has to agree on that id. Taking the first one's would store a batch
      // under a pairing half of it contradicts, which is exactly the kind of silent mismatch this
      // check exists to stop.
      const ids = new Set(sane.map((r) => r.traccarDeviceId ?? null));
      if (ids.size > 1) {
        this.log.error(
          `Refused ${sane.length} forwarded record(s) from ${identifier}: the batch carries ${ids.size} different Traccar ids (${[...ids].join(', ')})`,
        );
        await this.reject(outcome, origin, identifier, 'traccar-id-varies', sane);
        continue;
      }
      const pairing = await this.devices.rememberTraccarId(device, sane[0].traccarDeviceId, identifier);
      if (pairing === 'conflict') {
        // Another device already claims this Traccar id or identifier. Two devices, one pairing: the
        // records are refused and nothing is rewritten, because choosing a winner would move a
        // vehicle's history onto whichever row happened to be written first.
        this.log.error(
          `Refused ${sane.length} forwarded record(s) from ${identifier}: Traccar id ${sane[0].traccarDeviceId} or the identifier is already paired with another device`,
        );
        await this.reject(outcome, origin, identifier, 'traccar-conflict', sane);
        continue;
      }
      if (pairing === 'binding-changed') {
        // The device is bound to one Traccar id and this batch names another. Traccar's ids are not
        // ours to follow: a reinstall hands out new ones, and moving the binding without an operator
        // would silently re-point a vehicle's history. Refused, and nothing is written.
        this.log.error(
          `Refused ${sane.length} forwarded record(s) from ${identifier}: bound to Traccar id ${device.traccarDeviceId}, this batch names ${sane[0].traccarDeviceId ?? 'none'}`,
        );
        await this.reject(outcome, origin, identifier, 'binding-changed', sane);
        continue;
      }

      const kept = sane.map((r) => r.position);
      const storeStarted = performance.now();
      const stored = await this.store(device, sane, origin);
      storeMs += performance.now() - storeStarted;
      outcome.stored += stored.inserted;
      outcome.duplicate += stored.duplicate;
      outcome.receipts += stored.receipts;
      this.totals.stored += stored.inserted;
      this.totals.duplicate += stored.duplicate;
      this.totals.receipts += stored.receipts;
      // A record we already had must not run the rules again: a forwarder retry or a replay would
      // otherwise raise a second trip or a second overspeed alert for the same movement.
      if (stored.inserted > 0) {
        const publishStarted = performance.now();
        await this.publish(device, kept);
        publishMs += performance.now() - publishStarted;
      }
    }

    this.totals.rejected += outcome.rejected.reduce((sum, r) => sum + r.records, 0);
    outcome.timings = {
      lookupMs: Math.round(lookupMs),
      storeMs: Math.round(storeMs),
      publishMs: Math.round(publishMs),
      totalMs: Math.round(performance.now() - startedAt),
    };
    this.timingSamples.push(outcome.timings);
    if (this.timingSamples.length > TIMING_SAMPLE_LIMIT) this.timingSamples.shift();
    return outcome;
  }

  /** Totals since the process started, plus the outcome of the last batch. */
  metrics(): {
    batches: number;
    received: number;
    stored: number;
    duplicate: number;
    rejected: number;
    traccarIdChanged: number;
    receipts: number;
    protocolMismatch: number;
    protocolUnknown: number;
    /** Rejected records by reason; each one is also a dead-letter row. */
    rejectedByReason: Record<string, number>;
    deviceAuth: { mode: string; auditFailures: number };
    /** Forward requests, which is what Traccar retries: one record can arrive several times. */
    requests: number;
    /** Positions actually written. Requests above this number are retries of records we already had. */
    uniquePositions: number;
    timings: {
      lookupMsP50: number; lookupMsP95: number;
      storeMsP50: number; storeMsP95: number;
      publishMsP50: number; publishMsP95: number;
    };
  } {
    const lookup = this.timingSamples.map((t) => t.lookupMs);
    const store = this.timingSamples.map((t) => t.storeMs);
    const publish = this.timingSamples.map((t) => t.publishMs);
    return {
      ...this.totals,
      rejectedByReason: Object.fromEntries(this.rejectedByReason),
      deviceAuth: { mode: deviceAuthMode(), auditFailures: this.deviceAuthAuditFailures },
      requests: this.totals.batches,
      uniquePositions: this.totals.stored,
      timings: {
        lookupMsP50: percentile(lookup, 50), lookupMsP95: percentile(lookup, 95),
        storeMsP50: percentile(store, 50), storeMsP95: percentile(store, 95),
        publishMsP50: percentile(publish, 50), publishMsP95: percentile(publish, 95),
      },
    };
  }

  /** Keeps the forwarder's identity keys on the records that survive the sanity check. */
  private async store(
    device: KnownDevice,
    sane: ForwardRecord[],
    origin: RecordOrigin,
  ): Promise<{ inserted: number; duplicate: number; receipts: number }> {
    const data: IngestRecord[] = sane.map((r) => ({
      ...r.position,
      fingerprint: r.fingerprint,
      deviceTime: r.deviceTime,
      traccarPositionId: r.traccarPositionId,
      // When Traccar stored the row. The retention job keeps a late upload alive with it, so an old fix
      // time alone never makes a position eligible for deletion.
      serverTime: r.serverTime ?? null,
    }));
    // The row records which path wrote it. Replay and a live connection are otherwise
    // indistinguishable: a replayed position two minutes old and a live device reporting now look the
    // same in every column, and so do a live device's hour-old upload and a replay.
    // The commit this request waits for is the commit that holds its records: the coalescer resolves
    // each caller only after the batch it belongs to has committed, so the listener's ack can never
    // run ahead of the write.
    const { inserted, receipts } = await this.writes.enqueue({ device, records: data, origin });
    // "Last seen" means the device connected, and the path is what says so - not the age of the fix it
    // carried. A GT06 that calls now and uploads positions from an hour ago is connected now; a replay
    // of a position from a minute ago is not connected at all. Judging this by the gap between the fix
    // time and now was the same mistake the record origin replaced, in the other direction.
    if (origin === 'live') {
      await this.devices.touch(device.id, { validFix: sane.some((r) => r.position.gpsValid) });
    }
    return { inserted, duplicate: data.length - inserted, receipts };
  }

  private async publish(device: KnownDevice, kept: NormalizedPosition[]): Promise<void> {
    // Phase A: when the outbox is on, this work belongs to the worker. Running it here as well would
    // do the same state update, announce and rules run twice for one position - the duplicate alert
    // the outbox exists to prevent.
    if (process.env.OUTBOX_ENABLED === '1') return;
    const latest = await this.state.update(device.vehicleId, kept);
    if (latest && device.vehicleId) await this.notifier.vehicleUpdated(device.vehicleId);
    if (device.vehicleId) {
      await this.processor.process(device.vehicleId, kept).catch((e: Error) => this.log.error(`Rules failed: ${e.message}`));
    }
  }
}

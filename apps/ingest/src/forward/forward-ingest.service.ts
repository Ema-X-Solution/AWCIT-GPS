import { Injectable, Logger } from '@nestjs/common';
import { NormalizedPosition } from '@awcit/core';
import { DeviceRepo, KnownDevice } from '../persistence/device-repo.service';
import { Notifier } from '../persistence/notifier.service';
import { IngestRecord, PositionWriter } from '../persistence/position-writer.service';
import { VehicleState } from '../persistence/vehicle-state.service';
import { VehicleProcessor } from '../processing/vehicle-processor.service';
import { isSaneRecord } from '../processing/record-guard';
import { ForwardRecord } from './traccar-payload';

/** How recent a record has to be for the device to count as seen now. */
const RECENT_MS = 5 * 60_000;

export interface ForwardOutcome {
  /** Records the caller handed over. */
  received: number;
  /** New rows in `positions`. */
  stored: number;
  /** Records the database already had: same content, same device and time, or same Traccar id. */
  duplicate: number;
  /**
   * Records that were not stored and never will be: unregistered device, disabled device, bad values.
   * One entry per reason per device, with how many records it covers, so a caller can account for
   * every record it handed over rather than counting reasons.
   */
  rejected: Array<{ imei: string; reason: 'unregistered' | 'disabled' | 'invalid'; records: number }>;
}

/**
 * Writes forwarded positions through the same pipeline the device socket uses: store, update the
 * vehicle's latest state, tell the dashboard, then run trips and alerts. The rules never block the
 * response, exactly as they never block a device acknowledgement: the data is already stored.
 */
@Injectable()
export class ForwardIngest {
  private readonly log = new Logger(ForwardIngest.name);
  /**
   * Running totals since the process started. The load tests read them before and after a scenario to
   * tell a duplicate from a loss, and an operator can read them to see whether the forwarder is
   * delivering at all. Counters only: no ids, no coordinates, nothing that identifies a vehicle.
   */
  private readonly totals = { batches: 0, received: 0, stored: 0, duplicate: 0, rejected: 0 };

  constructor(
    private readonly devices: DeviceRepo,
    private readonly writer: PositionWriter,
    private readonly state: VehicleState,
    private readonly notifier: Notifier,
    private readonly processor: VehicleProcessor,
  ) {}

  async ingest(records: ForwardRecord[]): Promise<ForwardOutcome> {
    const outcome: ForwardOutcome = { received: records.length, stored: 0, duplicate: 0, rejected: [] };
    this.totals.batches++;
    this.totals.received += records.length;

    const byImei = new Map<string, ForwardRecord[]>();
    for (const record of records) {
      const list = byImei.get(record.imei);
      if (list) list.push(record);
      else byImei.set(record.imei, [record]);
    }

    for (const [imei, group] of byImei) {
      const device = await this.devices.findByImei(imei);
      if (!device) {
        // Never retried: a device has to be registered in our own database before its data counts.
        outcome.rejected.push({ imei, reason: 'unregistered', records: group.length });
        continue;
      }
      if (!device.enabled) {
        outcome.rejected.push({ imei, reason: 'disabled', records: group.length });
        continue;
      }

      // Checked record by record, not through sanitizeRecords: two records can share a timestamp and
      // the ones that survive have to keep their own fingerprint.
      const sane = group.filter((r) => isSaneRecord(r.position));
      if (sane.length < group.length) {
        outcome.rejected.push({ imei, reason: 'invalid', records: group.length - sane.length });
        this.log.warn(`Dropped ${group.length - sane.length} forwarded record(s) outside the allowed time or position range from ${imei}`);
      }
      if (sane.length === 0) continue;

      // Traccar's id for this device comes with every forwarded record; keeping it is what lets the
      // replay job ask for this device's positions later.
      await this.devices.rememberTraccarId(device, sane[0].traccarDeviceId);

      const kept = sane.map((r) => r.position);
      const stored = await this.store(device, sane);
      outcome.stored += stored.inserted;
      outcome.duplicate += stored.duplicate;
      this.totals.stored += stored.inserted;
      this.totals.duplicate += stored.duplicate;
      // A record we already had must not run the rules again: a forwarder retry or a replay would
      // otherwise raise a second trip or a second overspeed alert for the same movement.
      if (stored.inserted > 0) await this.publish(device, kept);
    }

    this.totals.rejected += outcome.rejected.reduce((sum, r) => sum + r.records, 0);
    return outcome;
  }

  /** Totals since the process started, plus the outcome of the last batch. */
  metrics(): { batches: number; received: number; stored: number; duplicate: number; rejected: number } {
    return { ...this.totals };
  }

  /** Keeps the forwarder's identity keys on the records that survive the sanity check. */
  private async store(device: KnownDevice, sane: ForwardRecord[]): Promise<{ inserted: number; duplicate: number }> {
    const data: IngestRecord[] = sane.map((r) => ({
      ...r.position,
      fingerprint: r.fingerprint,
      deviceTime: r.deviceTime,
      traccarPositionId: r.traccarPositionId,
      // When Traccar stored the row. The retention job keeps a late upload alive with it, so an old fix
      // time alone never makes a position eligible for deletion.
      serverTime: r.serverTime ?? null,
    }));
    const inserted = await this.writer.save(device, data);
    // "Last seen" means the device is reporting now. A device whose hour-old positions are being
    // replayed is still offline, and must not show as online because its history was recovered.
    const freshest = sane.reduce((a, b) => (b.position.timestamp > a.position.timestamp ? b : a));
    if (Date.now() - freshest.position.timestamp.getTime() <= RECENT_MS) await this.devices.touch(device.id);
    return { inserted, duplicate: data.length - inserted };
  }

  private async publish(device: KnownDevice, kept: NormalizedPosition[]): Promise<void> {
    const latest = await this.state.update(device.vehicleId, kept);
    if (latest && device.vehicleId) await this.notifier.vehicleUpdated(device.vehicleId);
    if (device.vehicleId) {
      await this.processor.process(device.vehicleId, kept).catch((e: Error) => this.log.error(`Rules failed: ${e.message}`));
    }
  }
}

import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { NormalizedPosition } from '@awcit/core';
import { PrismaOutboxStore } from './prisma-outbox.store';
import { OutboxEvent, OutboxWorker } from './outbox';
import { VehicleState } from './vehicle-state.service';
import { Notifier } from './notifier.service';
import { VehicleProcessor } from '../processing/vehicle-processor.service';

/**
 * The worker that does the work the forward path no longer waits for.
 *
 * Phase A. Once the outbox is switched on, a stored batch commits its work with it and the ack goes
 * out; this worker picks the work up afterwards, in the device's own order, and settles each event on
 * its own so one bad rules run cannot hold up a fleet.
 *
 * Off unless `OUTBOX_ENABLED=1`. The switch matters: the publish path still runs inline, and turning
 * the worker on without turning that off would run the rules twice.
 */
@Injectable()
export class OutboxWorkerService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(OutboxWorkerService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastPurge = 0;
  private busy = false;
  private readonly worker: OutboxWorker;

  constructor(
    private readonly store: PrismaOutboxStore,
    private readonly state: VehicleState,
    private readonly notifier: Notifier,
    private readonly processor: VehicleProcessor,
  ) {
    this.worker = new OutboxWorker(store, (event) => this.handle(event), { limit: 100 });
  }

  onModuleInit(): void {
    if (process.env.OUTBOX_ENABLED !== '1') {
      this.log.log('Outbox worker off (OUTBOX_ENABLED is not 1); the publish path still runs inline');
      return;
    }
    const intervalMs = Number(process.env.OUTBOX_INTERVAL_MS ?? 250);
    this.log.log(`Outbox worker every ${intervalMs}ms`);
    this.timer = setInterval(() => void this.drainOnce(), intervalMs);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * One pass, never overlapping itself: a second pass starting while the first is still handling would
   * put a device's events in a race with each other, which is the ordering the outbox exists to keep.
   */
  /** The queue's state, for `/metrics`: pending, the age of the oldest, and the last one processed. */
  async health() {
    return this.store.health();
  }

  async drainOnce(): Promise<{ processed: number; failed: number }> {
    if (this.busy) return { processed: 0, failed: 0 };
    this.busy = true;
    try {
      // Cleanup rides on the same tick: completed work older than the replay window is deleted, so the
      // table does not grow without bound and a replay can never resurrect a deleted key.
      const purgeEveryMs = Number(process.env.OUTBOX_PURGE_INTERVAL_MS ?? 600_000);
      const retentionMs = Number(process.env.OUTBOX_RETENTION_MS ?? 168 * 3600_000);
      if (Date.now() - this.lastPurge > purgeEveryMs) {
        this.lastPurge = Date.now();
        await this.store.purgeProcessed(retentionMs).catch((err: Error) =>
          this.log.warn(`Outbox purge failed: ${err.message}`),
        );
      }
      return await this.worker.runOnce();
    } catch (err) {
      this.log.warn(`Outbox pass failed: ${(err as Error).message}`);
      return { processed: 0, failed: 0 };
    } finally {
      this.busy = false;
    }
  }

  private async handle(event: OutboxEvent): Promise<void> {
    const records = this.recordsOf(event);
    // A work item that cannot act must fail, not complete. The first version returned quietly when the
    // vehicle or the records were missing, and the queue looked healthy while the map stood still -
    // the exact shape of failure this whole phase is meant to make impossible.
    if (!event.vehicleId) throw new Error(`outbox ${event.kind} event ${event.id} has no vehicle`);
    if (records.length === 0) throw new Error(`outbox ${event.kind} event ${event.id} carries no records`);
    switch (event.kind) {
      case 'state':
        await this.state.update(event.vehicleId, records);
        return;
      case 'notify':
        await this.notifier.vehicleUpdated(event.vehicleId);
        return;
      case 'rules':
        await this.processor.process(event.vehicleId, records);
        return;
      default:
        // An unknown kind is a bug, not a transient failure: retrying it forever would hide it.
        throw new Error(`unknown outbox kind ${String(event.kind)}`);
    }
  }

  /** The records a work row carries, rebuilt into the shape the state and rules code expects. */
  private recordsOf(event: OutboxEvent): NormalizedPosition[] {
    // jsonb comes back as an object from most drivers and as text from some; both are the same payload.
    const raw = typeof event.payload === 'string' ? JSON.parse(event.payload) : event.payload;
    const payload = raw as { records?: Array<Record<string, unknown>> } | null;
    const rows = payload?.records ?? [];
    return rows.map((r) => ({
      timestamp: new Date(String(r.timestamp)),
      latitude: Number(r.latitude),
      longitude: Number(r.longitude),
      speedKmh: Number(r.speedKmh ?? 0),
      heading: r.heading === null || r.heading === undefined ? null : Number(r.heading),
      altitude: r.altitude === null || r.altitude === undefined ? null : Number(r.altitude),
      satellites: r.satellites === null || r.satellites === undefined ? null : Number(r.satellites),
      gpsValid: Boolean(r.gpsValid),
      attributes: (r.attributes ?? {}) as Record<string, unknown>,
    })) as NormalizedPosition[];
  }
}

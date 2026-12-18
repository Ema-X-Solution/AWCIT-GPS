/**
 * The work that follows a stored position, claimed from the database instead of run in the request.
 *
 * Phase A. Today the forward path stores a batch and then updates vehicle state, announces it and runs
 * the trip and alert rules inside the same request that is waiting to be acked; at 200 devices on
 * 2026-12-18 that publish step measured p50 13.6 s, p95 56 s. The outbox writes a work item in the
 * same transaction as the positions, so the ack can go out as soon as the commit lands and the rest
 * happens behind it.
 *
 * What lives here is the part that can be reasoned about without a database: what an event is, how a
 * failure is scheduled for another try, and the worker loop's contract - order within a device,
 * one event's failure never taking the batch with it, and an event that was handled but not marked
 * done staying claimable rather than being counted as processed.
 */

export type OutboxKind = 'state' | 'notify' | 'rules';

export interface OutboxEvent {
  id: string;
  /** The device the work belongs to; ordering is per device, not global. */
  deviceId: string;
  vehicleId: string | null;
  kind: OutboxKind;
  payload: unknown;
  /** How many times handling has already failed. */
  attempts: number;
  /** When it may be claimed again. */
  availableAt: Date;
}

export interface OutboxStore {
  /**
   * Events that are due, oldest first, ordered so that a device's events come out in the order they
   * were written. The claim itself is `FOR UPDATE SKIP LOCKED` so two workers never take the same row.
   */
  claim(limit: number): Promise<OutboxEvent[]>;
  /** Mark one event done. Not called for an event that failed. */
  complete(id: string): Promise<void>;
  /** Settle a device's finished jobs together, when the store can do it in one statement. */
  completeMany?(ids: string[], deviceId: string): Promise<number>;
  /** Schedule another attempt, with the reason kept for the operator. */
  retry(id: string, error: string, availableAt: Date): Promise<void>;
}

/** The delay before the next attempt: 5 s, 30 s, 5 min, 30 min, then an hour. */
const RETRY_DELAYS_MS = [5_000, 30_000, 300_000, 1_800_000, 3_600_000];

/** When an event that has failed `attempts` times may be tried again, as a timestamp. */
export function nextAttemptAt(attempts: number, now: number): number {
  const index = Math.min(Math.max(attempts, 0), RETRY_DELAYS_MS.length - 1);
  return now + RETRY_DELAYS_MS[index];
}

export interface OutboxWorkerOptions {
  /** How many events one pass claims. */
  limit?: number;
  /** Injected so the retry schedule is testable. */
  now?: () => number;
}

export interface OutboxRunResult {
  processed: number;
  failed: number;
}

export class OutboxWorker {
  constructor(
    private readonly store: OutboxStore,
    private readonly handler: (event: OutboxEvent) => Promise<void>,
    private readonly options: OutboxWorkerOptions = {},
  ) {}

  /**
   * One pass: claim what is due, handle it in order, and settle each event on its own.
   *
   * Sequential on purpose. A device's events are ordered, and handling two of them at once would put
   * the rules in a race with themselves; the throughput that matters is across devices, and that comes
   * from running more than one worker, not from handling one device's events out of order.
   */
  async runOnce(): Promise<OutboxRunResult> {
    const limit = this.options.limit ?? 50;
    const now = this.options.now ?? Date.now;
    const events = await this.store.claim(limit);
    let processed = 0;
    let failed = 0;
    // Settled per device rather than per job: one round trip for a device's finished work instead of
    // three per job. A failure still settles on its own, because it schedules a retry.
    let pendingIds: string[] = [];
    let pendingDevice: string | null = null;
    const flush = async () => {
      if (pendingDevice === null || pendingIds.length === 0) return;
      const ids = pendingIds;
      const device = pendingDevice;
      pendingIds = [];
      pendingDevice = null;
      if (this.store.completeMany) {
        processed += await this.store.completeMany(ids, device);
      } else {
        for (const id of ids) await this.store.complete(id);
        processed += ids.length;
      }
    };
    for (const event of events) {
      if (pendingDevice !== null && event.deviceId !== pendingDevice) await flush();
      try {
        await this.handler(event);
        if (pendingDevice === null) pendingDevice = event.deviceId;
        pendingIds.push(event.id);
      } catch (err) {
        failed += 1;
        await flush();
        const message = (err as Error)?.message ?? String(err);
        // The retry is best effort: if the database is gone, the row keeps its old `available_at` and
        // is claimed again after the lock expires, which is the recovery path, not a lost event.
        await this.store
          .retry(event.id, message, new Date(nextAttemptAt(event.attempts, now())))
          .catch(() => undefined);
      }
    }
    await flush();
    return { processed, failed };
  }
}

import {
  ElectronBatchOutcome,
  ElectronSendOutcome,
} from './electron-client';
import {
  ELECTRON_MAX_EVENT_AGE_MS,
  ElectronEvent,
  ElectronPosition,
  ElectronPayloadError,
  isElectronSendableTime,
  toElectronEvent,
} from './electron-payload';

/**
 * The queue that carries positions to Electron, and the rules that move a row from one state to the
 * next. Everything in this file is a pure function or a plain interface, so the whole set of decisions
 * - what is retried, what is given up on, what counts as a duplicate - is testable without a database
 * and without a network.
 *
 * The shape follows `persistence/outbox.ts`: a store interface the worker owns, a claim that leases
 * its rows, and a settle that records what happened. It differs where the partner's protocol does:
 * one HTTP call carries up to a thousand events, so a claim is a batch and a settlement is a list.
 */

/** Where a queued position stands. The column is text; these are the only values it takes. */
export type ElectronOutboxStatus =
  | 'pending' // waiting, or waiting for another attempt
  | 'sent' // the partner queued it (202, or 207 with this event accepted)
  | 'duplicate' // the partner already had it (409, or 207 with this event a duplicate)
  | 'failed' // refused, and resending the same event cannot help (400, 401, or an unusable row)
  | 'expired' // older than the guide's 24 hour window, so it can never be accepted
  | 'dry_run'; // built and logged, deliberately not transmitted

/** One claimed row: the queue's own columns plus the position it describes, joined at claim time. */
export interface ElectronOutboxRow {
  id: string;
  /** The identifier Electron receives: our device IMEI as text. */
  deviceId: string;
  unitId: string;
  ts: Date;
  fingerprint: string;
  vehicleId: string | null;
  /** How many times this row has been claimed, including this claim. */
  attempts: number;
  /**
   * The position the row describes, joined at claim time. Null when the position is no longer stored
   * (retention, or a row enqueued by hand): the worker settles that as failed rather than sending an
   * event it cannot build.
   */
  position: ElectronPosition | null;
}

/** What to write back about one row. */
export interface ElectronSettlement {
  id: string;
  status: ElectronOutboxStatus;
  httpStatus?: number | null;
  eventId?: string | null;
  lastError?: string | null;
  /** For a retry: when the row may be claimed again. Ignored by a terminal status. */
  availableAt?: Date;
}

export interface ElectronOutboxStore {
  /**
   * Rows that are due, oldest first, leased for this worker. The claim is
   * `FOR UPDATE SKIP LOCKED`, so two workers never take the same row, and it increments `attempts`
   * as it takes them: a worker that dies mid-batch has used its attempt, which is what keeps a
   * crashing row from being retried at full speed.
   */
  claim(limit: number, now: Date): Promise<ElectronOutboxRow[]>;
  /** Record the fate of a claimed batch, in one statement. */
  settle(settlements: ElectronSettlement[], now: Date): Promise<number>;
  /** Mark everything older than the cutoff expired. Returns how many rows that was. */
  expire(cutoff: Date): Promise<number>;
}

/**
 * The delay before the next attempt: 1 s, 2 s, 4 s, 8 s, 16 s, 32 s, then a minute - the guide's own
 * example (§6), capped where it caps. Attempts past the end keep the last delay rather than growing
 * without bound, and the 24 hour window is what finally stops the row.
 */
const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000] as const;

/** The wait after `attempts` failed tries, where `attempts` counts the one just made. */
export function electronBackoffMs(attempts: number): number {
  const index = Math.min(Math.max(attempts - 1, 0), BACKOFF_MS.length - 1);
  return BACKOFF_MS[index];
}

/** A position the partner would refuse for its age alone. */
export function isExpired(ts: Date, now: Date): boolean {
  return now.getTime() - ts.getTime() > ELECTRON_MAX_EVENT_AGE_MS;
}

/**
 * The row's fate for one event's outcome.
 *
 * The two decisions that matter are here: a duplicate is a success (the partner has the event), and a
 * refusal that no retry can change is a failure recorded now rather than a retry that will be refused
 * again. `retryAfterMs` from the partner wins when it is longer than our own backoff - they know when
 * they will be ready better than we do - and is ignored when it is shorter.
 */
export function settlementFor(
  row: ElectronOutboxRow,
  outcome: ElectronSendOutcome,
  now: Date,
): ElectronSettlement {
  switch (outcome.kind) {
    case 'accepted':
      return { id: row.id, status: 'sent', httpStatus: outcome.httpStatus, eventId: outcome.eventId ?? null, lastError: null };
    case 'duplicate':
      return { id: row.id, status: 'duplicate', httpStatus: outcome.httpStatus, lastError: null };
    case 'unauthorized':
    case 'rejected':
      return {
        id: row.id,
        status: 'failed',
        httpStatus: outcome.httpStatus,
        lastError: outcome.error ?? `refused with HTTP ${outcome.httpStatus}`,
      };
    case 'retry': {
      const wait = Math.max(electronBackoffMs(row.attempts), outcome.retryAfterMs ?? 0);
      return {
        id: row.id,
        status: 'pending',
        httpStatus: outcome.httpStatus,
        lastError: outcome.error ?? null,
        availableAt: new Date(now.getTime() + wait),
      };
    }
  }
}

/**
 * How often the partner accepts a report for one vehicle.
 *
 * The guide's §6 rule: "at least once every 30 seconds while the vehicle ignition is on and hourly when
 * off". Our devices report every ten seconds or so, so sending everything we store would break the
 * stated rate by a factor of three. The rule is applied where the queue is written, which is the only
 * place that can see both the new position and the last one already queued for that vehicle.
 */
export const ELECTRON_MOVING_GAP_MS = 30_000;
export const ELECTRON_STOPPED_GAP_MS = 60 * 60_000;

/** A position as the throttle reads it: when it happened, and whether the vehicle was working. */
export interface ElectronCandidate {
  ts: Date;
  speedKmh?: number;
  ignition?: boolean;
  /** Already decided by the caller (the backfill reads it in SQL); preferred when present. */
  moving?: boolean;
}

/**
 * Whether a position counts as "the vehicle is on".
 *
 * Either signal is enough, and that is deliberate: a truck creeping in traffic reports speed, a truck
 * idling at a loading bay reports ignition, and either way the partner expects the 30 second cadence.
 * Only a vehicle that is both stationary and switched off falls to the hourly rate.
 */
export function isMoving(candidate: ElectronCandidate): boolean {
  if (typeof candidate.moving === 'boolean') return candidate.moving;
  return (candidate.speedKmh ?? 0) > 0 || candidate.ignition === true;
}

/** The gap this position has to keep from the last one queued for its vehicle. */
export function electronGapMs(candidate: ElectronCandidate): number {
  return isMoving(candidate) ? ELECTRON_MOVING_GAP_MS : ELECTRON_STOPPED_GAP_MS;
}

/**
 * The positions that may be queued, given what was already queued for this vehicle.
 *
 * The comparison is between event times, never insertion times: a backfill of this morning's positions
 * has to obey the same rate as the live path did, and using "now" would make every backfilled row look
 * thirty seconds apart from the last one stored hours ago.
 *
 * A skipped position leaves no trace - it is not failed, not pending, not deferred. It is a report the
 * partner did not ask for, and inventing a row for it would fill the queue with work whose only
 * outcome is to be refused for breaking the rate.
 */
export function throttleCandidates<T extends ElectronCandidate>(
  candidates: T[],
  lastQueuedTs: Date | null,
): T[] {
  const ordered = [...candidates].sort((a, b) => a.ts.getTime() - b.ts.getTime());
  const kept: T[] = [];
  let cursor = lastQueuedTs ? lastQueuedTs.getTime() : null;
  for (const candidate of ordered) {
    const at = candidate.ts.getTime();
    if (cursor !== null && at - cursor < electronGapMs(candidate)) continue;
    kept.push(candidate);
    cursor = at;
  }
  return kept;
}

/** What the forwarder needs from the transport, so a test can stand in for it. */
export interface ElectronBatchSender {
  sendBatch(events: ElectronEvent[]): Promise<ElectronBatchOutcome>;
}

export interface ElectronForwarderOptions {
  /** The most events one pass claims, and one request carries. The guide's ceiling is 1,000. */
  batchMax: number;
  /** Build and log the events, transmit nothing. */
  dryRun: boolean;
  /** Injected so the retry schedule and the expiry sweep are testable. */
  now?: () => Date;
  logger?: { log(message: string): void; warn(message: string): void };
  /** How many payloads a dry run prints. Enough to read, few enough not to bury the log. */
  dryRunLogLimit?: number;
}

export interface ElectronPassResult {
  expired: number;
  claimed: number;
  sent: number;
  duplicates: number;
  failed: number;
  retried: number;
  dryRun: number;
}

/**
 * One pass of the queue.
 *
 * The order is the one that keeps the promise the guide makes: expire first (a row past 24 hours can
 * never be accepted, so sending it wastes the batch's space), then claim, then build every event
 * before sending any. A row that cannot be built at all is settled as failed in the same pass, so a
 * single malformed position never blocks the thousand behind it.
 */
export class ElectronForwarder {
  private readonly now: () => Date;
  private readonly logger: { log(message: string): void; warn(message: string): void };
  private readonly dryRunLogLimit: number;

  constructor(
    private readonly store: ElectronOutboxStore,
    private readonly sender: ElectronBatchSender,
    private readonly options: ElectronForwarderOptions,
  ) {
    this.now = options.now ?? (() => new Date());
    this.logger = options.logger ?? { log: () => undefined, warn: () => undefined };
    this.dryRunLogLimit = options.dryRunLogLimit ?? 20;
  }

  async runOnce(): Promise<ElectronPassResult> {
    const now = this.now();
    const result: ElectronPassResult = {
      expired: await this.store.expire(new Date(now.getTime() - ELECTRON_MAX_EVENT_AGE_MS)),
      claimed: 0,
      sent: 0,
      duplicates: 0,
      failed: 0,
      retried: 0,
      dryRun: 0,
    };

    const rows = await this.store.claim(this.options.batchMax, now);
    result.claimed = rows.length;
    if (rows.length === 0) return result;

    const settlements: ElectronSettlement[] = [];
    const buildable: Array<{ row: ElectronOutboxRow; event: ElectronEvent }> = [];
    for (const row of rows) {
      if (!isElectronSendableTime(row.ts, now)) {
        settlements.push({ id: row.id, status: 'expired', lastError: 'outside the 24 hour window' });
        continue;
      }
      if (!row.position) {
        settlements.push({ id: row.id, status: 'failed', lastError: 'the position is no longer stored' });
        continue;
      }
      try {
        buildable.push({ row, event: toElectronEvent({ imei: row.deviceId, unitId: row.unitId, position: row.position }) });
      } catch (err) {
        const reason = err instanceof ElectronPayloadError ? `${err.reason}: ${err.message}` : (err as Error)?.message ?? String(err);
        settlements.push({ id: row.id, status: 'failed', lastError: reason });
      }
    }

    if (this.options.dryRun) {
      // The dry run prints exactly what a live run would put on the wire, one line per event, so a
      // reviewer can compare a payload field by field with the guide without a key or a network.
      buildable.forEach(({ event }, index) => {
        if (index < this.dryRunLogLimit) this.logger.log(`electron dry-run event: ${JSON.stringify(event)}`);
      });
      if (buildable.length > this.dryRunLogLimit) {
        this.logger.log(`electron dry-run: ${buildable.length - this.dryRunLogLimit} further events not printed`);
      }
      for (const { row } of buildable) settlements.push({ id: row.id, status: 'dry_run', lastError: null });
    } else if (buildable.length > 0) {
      const outcome = await this.sender.sendBatch(buildable.map((b) => b.event));
      buildable.forEach(({ row }, index) => {
        // The client answers one outcome per event in order; a missing one is already a retry.
        const one = outcome.outcomes[index] ?? { kind: 'retry' as const, httpStatus: outcome.httpStatus, error: 'no outcome' };
        settlements.push(settlementFor(row, one, now));
      });
    }

    if (settlements.length > 0) await this.store.settle(settlements, now);
    for (const s of settlements) {
      if (s.status === 'sent') result.sent += 1;
      else if (s.status === 'duplicate') result.duplicates += 1;
      else if (s.status === 'failed') result.failed += 1;
      else if (s.status === 'dry_run') result.dryRun += 1;
      else if (s.status === 'pending') result.retried += 1;
      else if (s.status === 'expired') result.expired += 1;
    }
    return result;
  }
}

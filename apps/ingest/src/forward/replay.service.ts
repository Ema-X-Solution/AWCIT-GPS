import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { DeviceRepo } from '../persistence/device-repo.service';
import { ProtocolStatus } from '../persistence/protocol-status.service';
import { Prisma } from '@awcit/db';
import { PrismaService } from '../persistence/prisma.service';
import { forwardConfig, ForwardConfig } from './forward.config';
import { ForwardIngest } from './forward-ingest.service';
import { tripFault } from './failpoint';
import { TraccarClient } from './traccar-client';
import { TraccarPositionsSql } from './traccar-positions-sql';
import { ForwardRecord, ForwardReply, TraccarPositionJson, readForwardRow } from './traccar-payload';
import { CommandReplyWriter } from './command-reply-writer.service';

export interface ReplaySummary {
  from: string;
  to: string;
  /** Devices that could be read this run: enabled, with a Traccar id. */
  eligible: number;
  /** Devices whose window was actually started. */
  attempted: number;
  /** Which devices were started, so a caller can count distinct devices across passes. */
  attemptedIds: string[];
  /** Devices read all the way to `to`. */
  completed: number;
  /** Devices not finished: the budget ran out, or their read failed. */
  pending: number;
  /** Devices skipped because Traccar has no id for them yet; their recovery window stays open. */
  unmappedDevices: number;
  /**
   * Devices left for a later pass because their protocol is not active (suspended, or no row at all).
   * Nothing advanced for them: no cursor, no sweep point, no receipt. They resume where they stopped.
   */
  deferred: number;
  /** Records deferred with them: read from Traccar, not stored, not refused for good. */
  deferredRecords: number;
  /** Windows read, one per device per chunk. */
  chunks: number;
  /** Positions Traccar returned. */
  read: number;
  /** Records we handed to the ingest pipeline. */
  submitted: number;
  /** New rows. */
  stored: number;
  /** Records our database already had. */
  duplicate: number;
  /**
   * Records inside the window that the cursor had already carried this device past, and which the
   * overlap re-read. Not submitted: they are ordered at or before the cursor, so they were read by an
   * earlier run. Counted so the chunk still balances against what Traccar returned.
   */
  alreadyRead: number;
  /** Records the pipeline refused for good, written to replay_rejections with their reason. */
  rejected: number;
  /**
   * Rows that were the device's answer to a command, not a fix. Stored as answers in the command log,
   * never in `positions`. Counted so a caller can see they were handled rather than lost.
   */
  replies: number;
  /** Positions that could not be read into a record at all. */
  unreadable: number;
  /** Records neither stored, duplicated, rejected nor unreadable: a bug, and the device is held back. */
  unaccounted: number;
  /** Devices whose read failed or whose records were not fully accounted for. */
  failed: number;
  /** True when REPLAY_MAX_POSITIONS stopped the run before every device was finished. */
  budgetExhausted: boolean;
  /** Whether per-device progress was written after this run. */
  progressSaved: boolean;
  /** Positions the receipt sweep re-read behind the cursor. Zero unless the sweep ran. */
  swept: number;
  /** Swept positions that had no receipt and were submitted again. */
  sweptMissing: number;
  /** Of those, the ones old enough that they should have been stored already: a real gap. */
  sweptLate: number;
}

/**
 * What a backfill run should exit with.
 *
 * 0 only when every eligible device finished and nothing was left unresolved. An unmapped device is
 * not "fine": its positions could not be read at all, so the fleet was not fully recovered even if
 * every device that could be read was.
 */
export function backfillExitCode(summary: Pick<ReplaySummary, 'pending' | 'unmappedDevices'>): number {
  if (summary.pending > 0) return 2;
  if (summary.unmappedDevices > 0) return 3;
  return 0;
}

/**
 * One row of the replay cursor: when Traccar committed it, and which row it was.
 *
 * Both halves are needed. Traccar commits positions in its own order, so two rows can share a
 * serverTime and a timestamp alone cannot say which came last; and a row can be committed with a
 * serverTime earlier than one already processed, which is why the sweep behind the cursor exists.
 */
export interface ReplayCursor {
  serverTime: Date;
  positionId: bigint | null;
}

/** Order a position by (serverTime, positionId), the order the cursor moves in. */
function compareCursor(
  a: { serverTime?: Date | string | null; id?: number | null },
  b: ReplayCursor,
): number {
  const at = a.serverTime ? new Date(a.serverTime).getTime() : Number.NaN;
  if (!Number.isFinite(at)) return 1; // unorderable rows are always processed, never skipped
  const bt = b.serverTime.getTime();
  if (at !== bt) return at < bt ? -1 : 1;
  const aid = typeof a.id === 'number' && a.id > 0 ? BigInt(a.id) : null;
  const bid = b.positionId;
  if (aid === null || bid === null) return 0;
  return aid === bid ? 0 : aid < bid ? -1 : 1;
}

/** The later of two cursors, treating "no cursor yet" as older than any row. */
function maxCursor(a: ReplayCursor | null, b: ReplayCursor | null): ReplayCursor | null {
  if (!a) return b;
  if (!b) return a;
  const bAsPosition = { serverTime: b.serverTime, id: b.positionId === null ? null : Number(b.positionId) };
  return compareCursor(bAsPosition, a) > 0 ? b : a;
}

/**
 * What one sweep pass did, field by field, so a pass can be read without guessing.
 *
 * `swept` counts rows read from Traccar (including rows seen by two windows), `rowsWithId` the ones
 * carrying a position id, `windows` the windows walked (not devices), `remainingKnown` the rows left
 * behind because the allowance or the page cap stopped the walk - unknown is not zero.
 */
interface SweepResult {
  windows: number;
  pages: number;
  swept: number;
  rowsWithId: number;
  missing: number;
  late: number;
  stored: number;
  duplicate: number;
  receiptsWritten: number;
  remainingKnown: number;
  /** Devices left for a later pass because their protocol is not active. Nothing advanced for them. */
  deferred: number;
  /** Records deferred with them: read from Traccar, not stored, not refused for good. */
  deferredRecords: number;
  capReached: number;
  /** Slices that stopped because the per-device allowance ran out, cap or not. */
  allowanceStopped: number;
  /** Rows the sweep could not turn into a record, so they can never be proven by a receipt. */
  rejected: number;
  /** Rows that answered a command: stored as answers, never as positions, and never "missing". */
  replies: number;
}

/** Pages one sweep window may walk before it gives up for this pass. */
const MAX_SWEEP_PAGES = 200;

/** How many records go to one database write. */
const BATCH = 500;
/** Devices read in parallel. Traccar is one process on the same host; this keeps it busy, not flooded. */
const CONCURRENCY = 4;

interface DeviceState {
  lastTo: Date | null;
  /**
   * Traccar's serverTime and position id of the last row this device processed. The periodic replay
   * resumes after this pair, not after the clock: a row Traccar commits late with an earlier
   * serverTime is ordered before the cursor, and the receipt sweep is what proves it was stored.
   */
  cursorServerTime: Date | null;
  cursorPositionId: bigint | null;
  pendingSince: Date | null;
  /** How far a one-off backfill over a named window has got for this device. */
  backfillTo: Date | null;
  /** The window that progress belongs to. Progress from another window is not reusable. */
  backfillFrom: Date | null;
  /** Repair's own position, kept apart from both of the above. */
  repairTo: Date | null;
  repairFrom: Date | null;
  /** Which repair invocation wrote that position. A position from another repair is not reusable. */
  repairSession: string | null;
}

interface DeviceWork {
  id: string;
  imei: string;
  traccarDeviceId: number;
  /** The protocol the device was registered as: the switch that decides whether it may be replayed. */
  protocol: string;
}

interface Rejection {
  deviceId: string;
  reason: string;
  records: number;
  from: Date;
  to: Date;
}

/**
 * Sends the positions our API never received.
 *
 * Traccar is a buffer, not a source of truth: this reads what it stored inside its retention window
 * and pushes the ones missing from our database through the same pipeline the live forwarder uses.
 * Every write is idempotent at the database - the record's fingerprint and Traccar's position id both
 * make a repeat an `ON CONFLICT DO NOTHING` - so it is safe to run as often as you like, from more
 * than one process at once, and again after a kill.
 *
 * Three things it does deliberately:
 *
 * - Progress is per device (`device_replay_state`), so one device that cannot be read never holds the
 *   rest of the fleet back, and each device resumes from where it stopped.
 * - Recovery is read in bounded chunks (`REPLAY_CHUNK_MINUTES`) from the device's own progress, not
 *   from a fixed lookback. A twelve-hour outage is twelve chunks, not the last hour with eleven hours
 *   silently dropped.
 * - A device's progress only moves past a window when every record in it is accounted for: stored,
 *   already present, refused for good with the reason written down, or unreadable. Anything else is a
 *   bug, and that device is held where it is rather than walking past records nobody counted.
 */
@Injectable()
export class ReplayService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(ReplayService.name);
  private readonly config: ForwardConfig = forwardConfig();
  private firstRun?: NodeJS.Timeout;
  private timer?: NodeJS.Timeout;
  private running = false;
  /** The last receipt sweep's counts, kept for the metrics endpoint. */
  private lastSweep: { at: string; swept: number; missing: number; late: number; stored: number } | null = null;
  /**
   * When each device was last reconciled. In memory on purpose: a restart reconciles every device
   * again, which costs one wider read and cannot skip a row.
   */
  private readonly reconciledAt = new Map<string, number>();


  constructor(
    private readonly ingest: ForwardIngest,
    private readonly client: TraccarClient,
    private readonly sql: TraccarPositionsSql,
    private readonly devices: DeviceRepo,
    private readonly prisma: PrismaService,
    private readonly protocols: ProtocolStatus,
    // The device's answers, written where the command log reads them. A replay is the second path that
    // sees Traccar's rows, and a row that answered a command must leave it the same way on both.
    private readonly replies: CommandReplyWriter,
  ) {}

  /**
   * The reader the cursor agrees with.
   *
   * Progress is `(serverTime, positionId)`. Traccar's REST API filters positions by `fixTime`, so a
   * late upload (old fix, committed now) is invisible to it and the cursor walks past it for good.
   * `tc_positions` answers in `serverTime`, so that is the default source; the API stays available
   * for a deployment with no read-only database account, where the gap is real and is logged.
   */
  private reader(): {
    /** Whether this reader honours limit/after. A reader that does not is read once per window. */
    readonly paginates?: boolean;
    positions(
      deviceId: number,
      from: Date,
      to: Date,
      options?: { limit?: number; after?: { serverTime: Date; id: number } },
    ): Promise<TraccarPositionJson[]>;
  } {
    // API mode is a deliberate choice, never a fallback: it reads by fixTime and cannot see a late
    // upload, so a deployment must ask for it. Everything else reads the table.
    if (this.config.replay.reader === 'api') return this.client;
    return this.sql;
  }

  onModuleInit(): void {
    if (!this.config.replay.enabled) {
      this.log.log('Replay off: TRACCAR_TOKEN is not set');
      return;
    }
    if (this.config.maintenance) {
      this.log.log('Replay scheduled runs off: this is a maintenance process');
      return;
    }
    // The first run waits a moment: on a restart the forwarder may be reconnecting at the same time.
    this.firstRun = setTimeout(() => this.schedule(), 10_000).unref();
    this.timer = setInterval(() => this.schedule(), this.config.replay.intervalMs);
    this.timer.unref();
    if (this.config.replay.reader === 'sql') {
      if (!this.config.replay.dbUrl) {
        // No positions account: recovery is stopped here rather than run against a reader that reads
        // another clock. No cursor moves, and ingest and linking are untouched.
        this.log.error(
          'Replay stopped: REPLAY_READER=sql needs TRACCAR_REPLAY_DB_URL (a read-only account with SELECT on ' +
            'tc_positions). No cursor is moved and no device is read until it is set. Ingest and linking keep running.',
        );
        return;
      }
      this.log.log(`Replay reads ${this.sql.describe()}; the cursor and the reader share one clock`);
    } else {
      this.log.warn(
        'Replay reads Traccar\'s /api/positions, which filters by fixTime: a device that uploads fixes older ' +
          'than the cursor window is not recovered. Set REPLAY_READER=sql with a read-only Traccar database account.',
      );
    }
    this.log.log(
      `Replay every ${this.config.replay.intervalMs / 1000}s, per device, chunks of ${this.config.replay.chunkMs / 60_000} minutes, ` +
        `${this.config.replay.retentionMs / 3_600_000}h of recoverable history`,
    );
  }

  onApplicationShutdown(): void {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * A scheduled run must never produce an unhandled rejection: a Traccar restart or a database blip
   * is expected, and the devices that failed keep their own window for the next tick.
   */
  private schedule(): void {
    this.run().catch((err: Error) => this.log.error(`Replay run failed: ${err.message}`));
  }

  /**
   * One pass over the fleet.
   *
   * Without arguments every device continues from its own stored progress, in chunks. With `from` and
   * `to` it is a historical recovery over exactly that window for every device, regardless of where
   * the normal replay has got to - which is what an outage needs, because progress may already have
   * walked past the window. `advanceCursor` decides whether such a run also moves each device's stored
   * progress; a historical recovery leaves it alone by default.
   */
  async run(
    options: {
      from?: Date;
      to?: Date;
      advanceCursor?: boolean;
      /**
       * replay   - the periodic job, continuing from each device's own cursor
       * backfill - a historical window with its own resumable progress
       * repair   - re-verify a range and fix what is missing, ignoring every saved position and
       *            leaving the periodic cursor alone
       */
      progress?: 'replay' | 'backfill' | 'repair';
      /**
       * Repair's session identity. Passes of one repair share it and resume each other's position; a
       * different session starts at the window start and re-verifies the range, because re-verifying
       * is the only reason repair exists. Omitted, one is generated for this call.
       */
      repairSession?: string;
    } = {},
  ): Promise<ReplaySummary> {
    const to = options.to ?? new Date();
    const explicit = options.from !== undefined;
    // A backfill carries its own per-device progress: it resumes a named window where it stopped,
    // without moving the steady-state cursor, and a device it has already finished is skipped.
    const repair = options.progress === 'repair' && explicit;
    // A repair with no session of its own still gets one, so it can never inherit another repair's
    // position: the default is to re-verify, never to trust.
    const repairSession = repair ? (options.repairSession ?? randomUUID()) : null;
    const backfill = options.progress === 'backfill' && explicit;
    // Repair writes no progress at all: it re-verifies a range, and its outcome is the rows it found
    // missing, not a position to resume from.
    const saveProgress = repair
      ? true
      : explicit
        ? options.advanceCursor !== false || backfill
        : options.advanceCursor !== false;
    const summary: ReplaySummary = {
      from: options.from?.toISOString() ?? '',
      to: to.toISOString(),
      eligible: 0,
      attempted: 0,
      attemptedIds: [],
      completed: 0,
      pending: 0,
      unmappedDevices: 0,
      deferred: 0,
      deferredRecords: 0,
      chunks: 0,
      read: 0,
      submitted: 0,
      stored: 0,
      duplicate: 0,
      alreadyRead: 0,
      rejected: 0,
      replies: 0,
      unreadable: 0,
      unaccounted: 0,
      failed: 0,
      budgetExhausted: false,
      progressSaved: false,
      swept: 0,
      sweptMissing: 0,
      sweptLate: 0,
    };
    if (!this.config.replay.enabled) return summary;
    if (this.running) {
      // The run in flight already covers this window; the next tick picks up from its progress.
      this.log.debug('Replay skipped: the previous run has not finished');
      return summary;
    }

    this.running = true;
    const started = Date.now();
    try {
      const work = await this.devices.listForReplay();
      const unmapped = await this.devices.listUnmapped();
      summary.eligible = work.length;
      summary.unmappedDevices = unmapped.length;

      const states = await this.readStates();
      const done: Array<{ deviceId: string; to: Date; cursor: ReplayCursor | null }> = [];
      const stuck: Array<{ deviceId: string; error: string; from: Date; completedTo: Date | null }> = [];
      const rejections = new Map<string, Rejection>();
      const earliest = new Date(to.getTime() - this.config.replay.retentionMs);

      // An unmapped device is not skipped silently: it is recorded as waiting for recovery from the
      // start of the window it could not be read over, so its positions are still there to recover
      // when the id arrives - even if that is several runs later.
      for (const device of unmapped) {
        stuck.push({
          deviceId: device.id,
          error: 'no Traccar device id',
          from: options.from ?? earliest,
          completedTo: null,
        });
      }

      // Progress is written as the run goes, not only at the end: a kill in the middle of a long
      // recovery then costs at most the batch in flight, instead of everything the run had finished.
      const flushProgress = async (): Promise<void> => {
        // Repair writes only its own per-chunk checkpoints: its refusals go with them, and it must
        // never touch the periodic cursor.
        if (!saveProgress || repair) return;
        if (done.length === 0 && stuck.length === 0 && rejections.size === 0) return;
        await this.saveProgress(
          done.splice(0),
          stuck.splice(0),
          new Map(rejections),
          backfill ? (options.from as Date) : null,
        );
        rejections.clear();
        summary.progressSaved = true;
      };

      let budget = this.config.replay.maxPositions;
      for (let i = 0; i < work.length; i += CONCURRENCY) {
        const slice = work.slice(i, i + CONCURRENCY);
        await Promise.all(
          slice.map(async (device) => {
            const state = states.get(device.id) ?? {
              lastTo: null,
              cursorServerTime: null,
              cursorPositionId: null,
              pendingSince: null,
              backfillTo: null,
              backfillFrom: null,
              repairTo: null,
              repairFrom: null,
              repairSession: null,
            };
            const start = repair
              ? this.repairStart(state, options.from as Date, repairSession as string)
              : backfill
                ? this.backfillStart(state, options.from as Date)
                : explicit
                  ? (options.from as Date)
                  : this.windowStart(state, earliest);
            if (start >= to) {
              // Already caught up: nothing to read, and its progress stays where it is.
              summary.completed++;
              return;
            }
            summary.attempted++;
            summary.attemptedIds.push(device.id);
            try {
              const result = await this.replayDevice(
                device,
                start,
                to,
                budget,
                summary,
                rejections,
                // Records are committed by the ingest call before this runs: the checkpoint can only
                // ever be behind the data, never ahead of it.
                async (chunkTo, chunkRejections, cursor) => {
                  await this.saveCheckpoint(
                    device.id,
                    chunkTo,
                    backfill ? (options.from as Date) : null,
                    chunkRejections,
                    repair ? (options.from as Date) : null,
                    repairSession,
                    // Only the periodic replay owns the cursor: a backfill or a repair over a named
                    // window must not move where the steady state has got to.
                    !explicit && !backfill && !repair ? cursor : null,
                  );
                },
                // Where the cursor already is. Rows at or before it were read by an earlier run.
                !explicit && !backfill && !repair && state.cursorServerTime
                  ? { serverTime: state.cursorServerTime, positionId: state.cursorPositionId }
                  : null,
              );
              budget -= result.spent;
              if (result.completedTo !== null) {
                done.push({
                  deviceId: device.id,
                  to: result.completedTo,
                  cursor: explicit || backfill || repair ? null : result.cursor,
                });
              }
              if (!result.error && result.completedTo?.getTime() === to.getTime()) summary.completed++;
              else summary.pending++;
              if (result.error) {
                summary.failed++;
                stuck.push({
                  deviceId: device.id,
                  error: result.error,
                  from: start,
                  completedTo: result.completedTo,
                });
                this.log.warn(`Replay stopped for device ${device.imei}: ${result.error}`);
              }
            } catch (err) {
              // One device's failure is its own: the others keep their progress and the run continues.
              summary.failed++;
              summary.pending++;
              stuck.push({
                deviceId: device.id,
                error: (err as Error).message.slice(0, 200),
                from: start,
                completedTo: null,
              });
              this.log.warn(`Replay could not read device ${device.imei}: ${(err as Error).message}`);
            }
          }),
        );
        // Small batches: a device is the unit of progress, and a kill should cost only the few in
        // flight. Five keeps the write overhead invisible next to the HTTP reads.
        if (done.length + stuck.length >= 5) await flushProgress();
        if (budget <= 0) {
          summary.budgetExhausted = true;
          this.log.warn(
            `Replay stopped at REPLAY_MAX_POSITIONS=${this.config.replay.maxPositions}: ` +
              `${summary.completed} of ${summary.eligible} device(s) finished so far; each device keeps the ` +
              'progress it reached and the next run continues from there',
          );
          break;
        }
      }

      // Pending is what did not finish, whatever the reason: budget, failure, or a window that never
      // started. Derived from the totals so no path can report a fleet as complete when it is not.
      summary.pending = summary.eligible - summary.completed;
      tripFault('during-final-checkpoint');
      await flushProgress();
      // Behind the cursor, every pass: a row Traccar committed late with an earlier serverTime is
      // ordered before the cursor and would otherwise never be looked at again. Only rows with no
      // receipt are submitted, so this costs one read per device and writes nothing when all is well.
      if (!explicit && this.config.replay.sweep.enabled) {
        const swept = await this.sweepReceipts(to).catch((err: Error) => {
          this.log.warn(`Receipt sweep failed: ${err.message}`);
          return null;
        });
        if (swept) {
          summary.swept = swept.swept;
          summary.sweptMissing = swept.missing;
          summary.sweptLate = swept.late;
        }
      }
      this.log.log(
        `Replay ${summary.to}: ${summary.completed}/${summary.eligible} device(s) complete` +
          `${summary.pending ? `, ${summary.pending} pending` : ''}, ${summary.unmappedDevices} waiting for a Traccar id, ` +
          `${summary.chunks} chunk(s), read ${summary.read}, stored ${summary.stored}, already had ${summary.duplicate}, ` +
          `rejected ${summary.rejected}, answers ${summary.replies}, unreadable ${summary.unreadable}, ` +
          `unaccounted ${summary.unaccounted}, ` +
          `${summary.failed} failed${summary.budgetExhausted ? ', budget exhausted' : ''} (${Date.now() - started} ms)`,
      );
      return summary;
    } finally {
      this.running = false;
    }
  }

  /**
   * Re-reads the window behind the cursor and submits only the positions with no receipt.
   *
   * A receipt is written in the same transaction as the row it proves (see PositionWriter), so "no
   * receipt" means "this Traccar position was never stored by us", not "we think it was lost". That is
   * what makes this safe to run as often as the schedule likes: a row that is already stored is not
   * re-submitted, and a row that is not is stored exactly once, because the fingerprint makes the
   * insert idempotent.
   *
   * Two ages are reported separately, because they mean different things:
   *  - `recent`: no receipt yet, but Traccar committed it inside the grace window. It is in flight -
   *    the forwarder may still be delivering it, or this pass is reading it for the first time.
   *  - `late`: committed longer ago than the grace and still unproven. That is a gap: the forwarder
   *    failed, or a row was committed after the cursor walked past its serverTime. It is logged as a
   *    warning, and the records are submitted now.
   */
  async sweepReceipts(now: Date = new Date()): Promise<SweepResult> {
    const result: SweepResult = {
      windows: 0,
      pages: 0,
      swept: 0,
      rowsWithId: 0,
      missing: 0,
      late: 0,
      stored: 0,
      duplicate: 0,
      receiptsWritten: 0,
      remainingKnown: 0,
      deferred: 0,
      deferredRecords: 0,
      capReached: 0,
      allowanceStopped: 0,
      rejected: 0,
      replies: 0,
    };

    if (!this.config.replay.enabled || !this.config.replay.sweep.enabled) return result;
    const devices = await this.devices.listForReplay();
    const states = await this.readStates();
    const { lookbackMs, graceMs, maxPerDevice, reconcileMs, reconcileEveryMs } = this.config.replay.sweep;
    const graceEdge = new Date(now.getTime() - graceMs);

    for (let i = 0; i < devices.length; i += CONCURRENCY) {
      await Promise.all(
        devices.slice(i, i + CONCURRENCY).map(async (device) => {
          const state = states.get(device.id);
          // Nothing has been read for this device yet: the periodic pass owns the first read, and
          // sweeping a device that has no cursor would read its whole retention window twice.
          if (!state?.cursorServerTime) return;
          const from = new Date(state.cursorServerTime.getTime() - lookbackMs);
          // The reconciliation window: everything behind the cursor that the sweep's short lookback
          // cannot reach, so a row committed hours behind the cursor is still found. Run on a cadence
          // per device, not on every pass: reading a day of history every five minutes would cost more
          // than the recovery is worth.
          const reconcileFrom = new Date(now.getTime() - reconcileMs);
          const reconcile = reconcileMs > 0 && reconcileFrom < from && now.getTime() - (this.reconciledAt.get(device.id) ?? 0) >= reconcileEveryMs;
          // One allowance per device per pass, shared by the recent window, every slice of it and the
          // reconciliation window: a per-slice cap would let a device submit maxPerDevice per hour of
          // history in a single pass, which is not a cap at all.
          const budget = { left: maxPerDevice };
          // The sweep's own position, kept in its own table so it can never be mistaken for the replay
          // cursor. Each kind of window has its own row: the recent window resumes from where its last
          // slice stopped, and the reconciliation window keeps a point only inside one walk - it is
          // cleared when that walk finishes, so every cadence still re-reads its whole window and a row
          // that arrived behind the point is found. Without that point a window longer than the page cap
          // could only ever read its first MAX_SWEEP_PAGES pages and would never reach the rest.
          const stored = await this.prisma.deviceSweepState.findUnique({
            where: { deviceId_window: { deviceId: device.id, window: 'recent' } },
          });
          const resume =
            stored?.afterServerTime && stored.afterPositionId !== null
              ? { serverTime: stored.afterServerTime, id: Number(stored.afterPositionId) }
              : undefined;
          const storedReconcile = reconcile
            ? await this.prisma.deviceSweepState.findUnique({
                where: { deviceId_window: { deviceId: device.id, window: 'reconcile' } },
              })
            : null;
          const resumeReconcile =
            storedReconcile?.afterServerTime && storedReconcile.afterPositionId !== null
              ? { serverTime: storedReconcile.afterServerTime, id: Number(storedReconcile.afterPositionId) }
              : undefined;
          const persistFor = (window: 'recent' | 'reconcile', winFrom: Date, winTo: Date) =>
            async (after: { serverTime: Date; id: number } | null, completed: boolean): Promise<void> => {
            const at = new Date();
            // A first row for this device and window, and nothing else: an existing position is only ever
            // moved forward by the guarded update below, never overwritten by whoever wrote last.
            await this.prisma.deviceSweepState.createMany({
              data: [
                {
                  deviceId: device.id,
                  window,
                  afterServerTime: after?.serverTime ?? null,
                  afterPositionId: after ? BigInt(after.id) : null,
                  windowFrom: winFrom,
                  windowTo: winTo,
                  // No completion here: this row is created by whichever slice reaches the database first,
                  // and one empty slice finishing says nothing about the window the others are walking.
                  completedAt: null,
                },
              ],
              skipDuplicates: true,
            });
            if (after) {
              // Conditional on the stored position being older: a worker that was slower cannot move the
              // position back, and cannot erase a newer worker's progress with its own stale page.
              await this.prisma.deviceSweepState.updateMany({
                where: {
                  deviceId: device.id,
                  window,
                  // The row carries the pass that wrote it, in windowTo: a pass that started earlier
                  // cannot touch a row a later pass owns, so it can neither move the position back nor
                  // reopen a walk that later pass has finished.
                  windowTo: { lte: winTo },
                  OR: [
                    { afterServerTime: null },
                    { afterServerTime: { lt: after.serverTime } },
                    { afterServerTime: after.serverTime, afterPositionId: { lt: BigInt(after.id) } },
                  ],
                },
                data: {
                  afterServerTime: after.serverTime,
                  afterPositionId: BigInt(after.id),
                  windowFrom: winFrom,
                  windowTo: winTo,
                  updatedAt: at,
                  completedAt: null,
                },
              });
              return;
            }
            if (!completed) return;
            // Completion clears the position only when the stored one belongs to this window: a later
            // slice finishing must not wipe the progress of an earlier slice that is still unfinished.
            await this.prisma.deviceSweepState.updateMany({
              where: {
                deviceId: device.id,
                window,
                // The row must not belong to a later pass, and that is the whole condition: a pass that
                // resumed an earlier pass's point and finished the window in one page never wrote a page,
                // so its own marker is not on the row yet. Requiring equality here would leave such a
                // window unfinished forever. A pass older than the row is still refused.
                windowTo: { lte: winTo },
                afterServerTime: { gte: winFrom, lte: winTo },
              },
              data: {
                afterServerTime: null,
                afterPositionId: null,
                windowFrom: winFrom,
                windowTo: winTo,
                updatedAt: at,
                completedAt: at,
              },
            });
          };
          const persist = persistFor('recent', from, now);
          const persistReconcile = persistFor('reconcile', reconcileFrom, now);
          // Say where a resumed walk starts, with the point it read: a pass that continues from saved
          // progress is otherwise invisible, and "it did not start over" would rest on the row alone.
          if (resume && resume.serverTime >= from && resume.serverTime <= now) {
            this.log.log(
              `${device.imei}: sweep resumes after position ${resume.id} at serverTime ${resume.serverTime.toISOString()}`,
            );
          }
          if (resumeReconcile && resumeReconcile.serverTime >= reconcileFrom && resumeReconcile.serverTime <= from) {
            this.log.log(
              `${device.imei}: reconciliation resumes after position ${resumeReconcile.id} ` +
                `at serverTime ${resumeReconcile.serverTime.toISOString()}`,
            );
          }
          try {
            // Both windows are walked in slices of one chunk: a device with a hundred thousand rows in
            // the window would otherwise be collected into memory whole, which is exactly what paging
            // the query was supposed to prevent.
            let complete = true;
            // A deferred window ends the device's pass: nothing else is read for it, the reconciliation
            // window is not walked, and no completion is written. The next pass picks it up where it is.
            let deferred = false;
            for (let sliceFrom = from; sliceFrom < now; sliceFrom = new Date(sliceFrom.getTime() + this.config.replay.chunkMs)) {
              const sliceTo = new Date(Math.min(sliceFrom.getTime() + this.config.replay.chunkMs, now.getTime()));
              const step = await this.sweepWindow(device, sliceFrom, sliceTo, graceEdge, budget, result, false, {
                resume,
                persist,
              });
              complete = complete && step.completed;
              if (step.deferred) { deferred = true; break; }
            }
            if (reconcile && !deferred) {
              let reconciled = true;
              for (let sliceFrom = reconcileFrom; sliceFrom < from; sliceFrom = new Date(sliceFrom.getTime() + this.config.replay.chunkMs)) {
                const sliceTo = new Date(Math.min(sliceFrom.getTime() + this.config.replay.chunkMs, from.getTime()));
                const step = await this.sweepWindow(device, sliceFrom, sliceTo, graceEdge, budget, result, true, {
                  resume: resumeReconcile,
                  persist: persistReconcile,
                });
                reconciled = reconciled && step.completed;
                if (step.deferred) { deferred = true; break; }
              }
              // Only a reconciliation that walked its whole window counts as done: one that stopped on
              // the allowance or the page cap has seen part of it, and marking it complete would put the
              // rest out of reach until the next cadence.
              if (reconciled) {
                this.reconciledAt.set(device.id, now.getTime());
                // The walk finished: drop the point, so the next cadence re-reads the whole window and a
                // row that arrived behind where this walk had stopped is still found. Until then the
                // point is what keeps a window longer than the page cap reachable at all.
                await persistReconcile(null, true);
              }
            }
            if (complete && !deferred) await persist(null, true);
            if (deferred) {
              this.log.warn(
                `${device.imei}: the sweep window was deferred: protocol "${device.protocol}" is not active. ` +
                  'No point, no receipt and no completion were written; it resumes where it stopped',
              );
            } else if (!complete) {
              this.log.warn(
                `${device.imei}: the recent sweep window did not finish this pass (allowance or page cap); ` +
                  'it resumes where it stopped on the next pass',
              );
            }
          } catch (err) {
            // One device's read failing is that device's problem; the next pass tries again.
            this.log.warn(`Receipt sweep could not read ${device.imei}: ${(err as Error).message}`);
          }
        }),
      );
    }
    if (result.missing > 0 || result.pages > 0) {
      const mem = process.memoryUsage();
      this.log.log(
        `Receipt sweep: read ${result.swept}, rows with id ${result.rowsWithId}, missing ${result.missing} ` +
          `(${result.late} late), stored ${result.stored}, duplicate ${result.duplicate}, ` +
          `receipts written ${result.receiptsWritten}, remaining known ${result.remainingKnown}, ` +
          `pages ${result.pages}, windows ${result.windows}, ` +
          `cap reached ${result.capReached}, allowance stopped ${result.allowanceStopped}, rejected ${result.rejected}, ` +
          `answers ${result.replies}, ` +
          `deferred ${result.deferred}, deferred records ${result.deferredRecords}, ` +
          `rss ${Math.round(mem.rss / 1e6)}MB, heap ${Math.round(mem.heapUsed / 1e6)}MB` +
          // The counts are what this pass could see. A walk that stopped on the page cap or on the
          // allowance has not looked at the rest of its window, so "missing 0" here says nothing about
          // rows this pass never read - say so in the same line, not only in the per-device warning.
          (result.capReached > 0 || result.remainingKnown > 0 || result.allowanceStopped > 0 || result.deferred > 0
            ? `; sweep incomplete: ${result.capReached} window(s) stopped at the page cap, ` +
              `${result.allowanceStopped} stopped on the allowance, ` +
              `${result.deferred} deferred (${result.deferredRecords} row(s) not stored while the protocol was off), ` +
              `${result.remainingKnown} row(s) left behind the point - missing is not proof the window is clean`
            : ''),
      );
    }
    this.lastSweep = { at: now.toISOString(), swept: result.swept, missing: result.missing, late: result.late, stored: result.stored };
    return result;
  }

  /**
   * One window of one device, read in pages.
   *
   * The reader returns at most `pageSize` rows per query, so a window with more than one page must be
   * walked to its end: asking once and comparing that page's receipts would leave every row after the
   * first page unproven and unrecovered - silently, because the count would look consistent.
   */
  private async sweepWindow(
    device: { id: string; imei: string; traccarDeviceId: number; protocol: string },
    from: Date,
    to: Date,
    graceEdge: Date,
    budget: { left: number },
    result: SweepResult,
    reconcile = false,
    progress?: {
      resume?: { serverTime: Date; id: number };
      persist: (after: { serverTime: Date; id: number } | null, completed: boolean) => Promise<void>;
    },
  ): Promise<{ completed: boolean; deferred?: boolean }> {
    if (to <= from) return { completed: true };
    const pageSize = this.config.replay.pageSize;
    const paged = this.reader().paginates === true;
    // One resume point per device and kind of window. The window moves with the cursor on every pass,
    // so a key that included it would never match and the walk would start over each time. The point is
    // used only by the slice it falls inside, and a slice deletes it only if the point is its own: a
    // finished slice must never erase the progress of a slice that is still unfinished.
    const inside = (point: { serverTime: Date }): boolean => point.serverTime >= from && point.serverTime <= to;
    // Only a point that falls inside this slice is resumed from: the window moves between passes, and a
    // point from another slice would either skip rows or re-read them.
    let after = progress?.resume && inside(progress.resume) ? progress.resume : undefined;
    for (let page = 0; page < MAX_SWEEP_PAGES; page++) {
      // The switch is checked before every page, not once per pass: a protocol switched off after the
      // first page must stop the next one from being read or stored. Returning here writes no point and
      // no receipt, so the walk resumes exactly where it stopped when the protocol is active again, and
      // the window is never declared complete over rows that were deferred.
      const permission = await this.protocols.isActive(device.protocol, { fresh: true });
      if (!permission.active) {
        result.deferred++;
        this.log.warn(
          `${device.imei}: sweep deferred before ${reconcile ? 'reconcile' : 'recent'} page ${page + 1} ` +
            `at ${from.toISOString()}..${to.toISOString()}, protocol "${device.protocol}" is not active` +
            (permission.reason ? ` (${permission.reason})` : ''),
        );
        return { completed: false, deferred: true };
      }
      if (budget.left <= 0) {
        // The allowance ended at a page boundary with more to read: the walk did not finish, and the
        // summary has to say so even though no page was cut and nothing was left behind inside one.
        result.allowanceStopped++;
        return { completed: false };
      }
      const rows = await this.reader().positions(device.traccarDeviceId, from, to, {
        limit: paged ? pageSize : undefined,
        after: paged ? after : undefined,
      });
      if (page === 0) result.windows++;
      result.pages++;
      result.swept += rows.length;
      // Rows that carry a Traccar id. Not "unique ids": the same row can be seen by the recent window
      // and by the reconciliation window, and counting it twice is honest about the work done.
      const proven = rows.filter((row) => typeof row.id === 'number' && row.id > 0);
      result.rowsWithId += proven.length;
      const last = rows[rows.length - 1];
      const more = paged && rows.length >= pageSize && !!last && typeof last.id === 'number' && !!last.serverTime;
      const nextAfter = more ? { serverTime: new Date(last!.serverTime as string), id: last!.id as number } : undefined;

      if (proven.length > 0) {
        const have = await this.prisma.traccarReceipt.findMany({
          where: { deviceId: device.id, traccarPositionId: { in: proven.map((p) => BigInt(p.id as number)) } },
          select: { traccarPositionId: true },
        });
        const known = new Set(have.map((r) => r.traccarPositionId.toString()));
        const missing = proven.filter((p) => !known.has(String(p.id)));
        // A device's answer never gets a receipt, because nothing will ever store it as a position: it
        // would be reported "missing" on every pass for ever. It is written to the command log here
        // instead, the same row the live path writes, and the writer recognises a repeat so a pass over
        // the same window cannot add the same answer twice.
        const answers: ForwardReply[] = [];
        const missingPositions = missing.filter((position) => {
          const reading = readForwardRow(position, undefined, device.imei);
          if (reading.kind === 'reply') {
            answers.push(reading.reply);
            return false;
          }
          return true;
        });
        if (answers.length > 0) {
          result.replies += answers.length;
          try {
            await this.replies.save(answers);
          } catch (error) {
            this.log.warn(`${device.imei}: ${answers.length} answer(s) the sweep read were not stored: ${(error as Error).message}`);
          }
        }
        if (missingPositions.length > 0) {
          result.missing += missingPositions.length;
          const late = missingPositions.filter((p) => p.serverTime !== undefined && new Date(p.serverTime) < graceEdge);
          result.late += late.length;
          if (late.length > 0) {
            this.log.warn(
              `${device.imei}: ${late.length} position(s) older than ${Math.round(this.config.replay.sweep.graceMs / 1000)}s ` +
                `have no receipt${reconcile ? ' in the reconciliation window' : ''}; recovering them now`,
            );
          }
          const take = missingPositions.slice(0, Math.max(0, budget.left));
          budget.left -= take.length;
          const records: ForwardRecord[] = [];
          const refused = new Map<string, number>();
          for (const position of take) {
            const reading = readForwardRow(position, undefined, device.imei);
            if (reading.kind !== 'record') {
              // A row the converter refuses can never be proven by a receipt: count it with its reason
              // instead of dropping it, so the window is not reported as merely "missing".
              const reason = reading.kind === 'rejected' ? reading.reason : 'command-reply';
              result.rejected++;
              refused.set(reason, (refused.get(reason) ?? 0) + 1);
            } else {
              records.push(reading.record);
            }
          }
          if (refused.size > 0) {
            const reasons = [...refused.entries()].map(([reason, n]) => `${reason} ${n}`).join(', ');
            this.log.warn(`${device.imei}: ${[...refused.values()].reduce((a, b) => a + b, 0)} row(s) the sweep cannot store (${reasons})`);
          }
          if (records.length > 0) {
            // Everything this service writes is a replay of Traccar's history, never a live connection.
            const outcome = await this.ingest.ingest(records, 'replay');
            // The switch can flip between the check above and the write. `protocol-suspended` is that
            // same event: the rows are not refused for good, they are deferred, so nothing is written
            // down as progress and the walk comes back to this page when the protocol is active again.
            const suspended = outcome.rejected
              .filter((r) => r.reason === 'protocol-suspended')
              .reduce((total, r) => total + r.records, 0);
            if (suspended > 0) {
              result.deferred++;
              result.deferredRecords += suspended;
              this.log.warn(
                `${device.imei}: sweep deferred at ${from.toISOString()}..${to.toISOString()}: ` +
                  `the protocol was switched off while a page was being stored (${suspended} row(s))`,
              );
              return { completed: false, deferred: true };
            }
            result.stored += outcome.stored;
            result.duplicate += outcome.duplicate;
            // Receipts actually written, counted by the writer's own insert: a refused record writes
            // none, and a receipt another writer already wrote is skipped by the unique index.
            result.receiptsWritten += outcome.receipts;
          }
          if (take.length < missing.length) {
            // The allowance ran out inside this page. The rows that were not taken must stay behind the
            // resume point, or the next pass would start after them and never see them again.
            const lastTaken = take[take.length - 1];
            if (progress && lastTaken && typeof lastTaken.id === 'number' && lastTaken.serverTime) {
              await progress.persist({ serverTime: new Date(lastTaken.serverTime), id: lastTaken.id }, false);
            }
            result.remainingKnown += missing.length - take.length;
            return { completed: false };
          }
        }
      }
      if (!more) {
        // A slice that reached its end writes nothing here: completion belongs to the whole window, and
        // the caller writes it once every slice has finished. A slice finishing must never clear the
        // position of another slice that stopped on the page cap.
        return { completed: true };
      }
      after = nextAfter;
      // The page's rows are committed before this line, so the position never moves past a record whose
      // write failed or that the pipeline could not account for.
      if (progress) await progress.persist(after!, false);
    }
    result.capReached++;
    this.log.warn(
      `${device.imei}: sweep window ${from.toISOString()}..${to.toISOString()} reached ${MAX_SWEEP_PAGES} pages; ` +
        `continuing after position ${after?.id} on the next pass`,
    );
    return { completed: false };
  }


  /** The last sweep's counts, for the metrics endpoint. */
  sweepMetrics(): { at: string; swept: number; missing: number; late: number; stored: number } | null {
    return this.lastSweep;
  }

  /**
   * Reads one device's window in chunks, writing everything through the same pipeline as the live
   * forwarder.
   *
   * Progress moves chunk by chunk, so a kill in the middle of a long recovery loses at most the chunk
   * in flight, and a record that cannot be accounted for stops the device exactly where it is.
   */
  private async replayDevice(
    device: DeviceWork,
    start: Date,
    to: Date,
    budget: number,
    summary: ReplaySummary,
    rejections: Map<string, Rejection>,
    checkpoint: (chunkTo: Date, rejections: Rejection[], cursor: ReplayCursor | null) => Promise<void>,
    cursorFrom: ReplayCursor | null,
  ): Promise<{
    completedTo: Date | null;
    read: number;
    spent: number;
    cursor: ReplayCursor | null;
    error?: string;
    /** True when the protocol was not active: nothing was read, written or checkpointed. */
    deferred?: boolean;
  }> {
    let cursor = start;
    let completedTo: Date | null = null;
    let read = 0;
    // Budget is spent on records this run actually had to look at. A page the cursor had already
    // walked past is re-read (the overlap) and costs nothing, or a window that is mostly overlap
    // would spend the whole budget re-reading rows it already had and never move forward.
    let spent = 0;
    let furthest: ReplayCursor | null = cursorFrom;
    while (cursor < to) {
      if (budget - spent <= 0) break;
      // The switch is checked between chunks, before anything for the next chunk is read or written.
      // Returning here advances no cursor, writes no receipt and records no rejection: the device
      // resumes from exactly this point when its protocol is active again, and a long suspension
      // cannot walk the cursor over rows that were never stored.
      const permission = await this.protocols.isActive(device.protocol, { fresh: true });
      if (!permission.active) {
        this.log.warn(
          `${device.imei}: replay deferred at ${cursor.toISOString()}, protocol "${device.protocol}" is not active` +
            (permission.reason ? ` (${permission.reason})` : ''),
        );
        summary.deferred += 1;
        return { completedTo: null, read, spent, cursor: furthest, deferred: true };
      }
      const chunkTo = new Date(Math.min(cursor.getTime() + this.config.replay.chunkMs, to.getTime()));
      // A chunk is read in pages. A device that uploads its whole buffer at once lands as one instant
      // with thousands of rows; one query for all of them is what the page size exists to prevent,
      // and the page boundary resumes on (serverTime, id) so no row is repeated or skipped.
      const paged = this.reader().paginates === true;
      let after: { serverTime: Date; id: number } | undefined;
      let reachedChunkEnd = true;
      let lastRead: { serverTime: Date; id: number } | null = null;
      let pageRejections: Rejection[] = [];
      for (;;) {
        // Checked before every page, not only before every chunk: one chunk can hold many pages, and a
        // protocol switched off after the first page must stop the next one from being read, stored or
        // checkpointed. Returning here leaves the cursor exactly where it was.
        const stillActive = await this.protocols.isActive(device.protocol, { fresh: true });
        if (!stillActive.active) {
          this.log.warn(
            `${device.imei}: replay deferred inside a chunk at ${cursor.toISOString()}, protocol ` +
              `"${device.protocol}" is not active${stillActive.reason ? ` (${stillActive.reason})` : ''}`,
          );
          summary.deferred += 1;
          return { completedTo: null, read, spent, cursor: furthest, deferred: true };
        }
        // A reader that does not page is asked once for the whole window: passing `after` to it would
        // return the same rows again and the loop would never finish.
        const positions = await this.reader().positions(device.traccarDeviceId, cursor, chunkTo, {
          limit: paged ? this.config.replay.pageSize : undefined,
          after: paged ? after : undefined,
        });
        tripFault('during-chunk');
        summary.chunks++;
        read += positions.length;
        summary.read += positions.length;

        const outcome = await this.ingestPositions(positions, device.imei, device.id, cursor, chunkTo, summary, furthest);
        furthest = maxCursor(furthest, outcome.cursor);
        // The switch can flip between the check above and the write. When the pipeline answers
        // `protocol-suspended`, that is the same event as the check: the rows are not refused for
        // good, they are deferred. Nothing is checkpointed, so they are read again next time, and the
        // refusal is not written down as a rejection a person would read as "these rows are bad".
        const suspendedRows = outcome.rejections
          .filter((r) => r.reason === 'protocol-suspended')
          .reduce((total, r) => total + r.records, 0);
        if (suspendedRows > 0) {
          this.log.warn(
            `${device.imei}: replay deferred at ${cursor.toISOString()}: the protocol was switched off while a page was being stored`,
          );
          // The rows were counted as rejected on the way out of the pipeline; here they are moved to
          // the deferral counters, because "the operator switched it off" is not "these rows are bad".
          summary.rejected -= suspendedRows;
          summary.deferred += 1;
          summary.deferredRecords += suspendedRows;
          return { completedTo: null, read, spent, cursor: furthest, deferred: true };
        }
        pageRejections = pageRejections.concat(outcome.rejections);
        spent += positions.length - outcome.alreadyRead;
        // The page balances against what Traccar returned, record by record: every position read is
        // either stored, already present, refused for good with a reason, unreadable, or the device's
        // answer to a command (which is stored as that answer and is not a position).
        const accounted =
          outcome.stored + outcome.duplicate + outcome.rejected + outcome.unreadable + outcome.replies + outcome.alreadyRead;
        if (
          accounted !== positions.length ||
          outcome.submitted + outcome.unreadable + outcome.replies + outcome.alreadyRead !== positions.length
        ) {
          summary.unaccounted += Math.abs(positions.length - accounted);
          return {
            completedTo,
            read,
            spent,
            cursor: furthest,
            error:
              `${positions.length} position(s) read, ${accounted} accounted for ` +
              `(stored ${outcome.stored}, duplicate ${outcome.duplicate}, rejected ${outcome.rejected}, ` +
              `answers ${outcome.replies}, unreadable ${outcome.unreadable}, already past the cursor ${outcome.alreadyRead})`,
          };
        }
        const last = positions[positions.length - 1];
        if (last && typeof last.id === 'number' && last.serverTime) {
          lastRead = { serverTime: new Date(last.serverTime), id: last.id };
        }
        if (!paged || positions.length < this.config.replay.pageSize) break; // the chunk is fully read
        if (budget - spent <= 0) {
          reachedChunkEnd = false;
          break;
        }
        if (!lastRead) break; // a full page with no usable row: stop rather than loop forever
        after = lastRead;
      }
      tripFault('after-inserts-before-checkpoint');
      // Commit first, then the checkpoint: a kill between the two re-reads a chunk and finds it
      // already stored, which is harmless. The other order would skip records nobody wrote.
      if (!reachedChunkEnd && lastRead) {
        // The budget ran out mid-chunk. Progress is saved at the last row actually read, not at the
        // chunk's end, so the next run resumes exactly there instead of re-reading or skipping.
        await checkpoint(lastRead.serverTime, pageRejections, furthest);
        completedTo = lastRead.serverTime;
        return { completedTo, read, spent, cursor: furthest };
      }
      await checkpoint(chunkTo, pageRejections, furthest);
      completedTo = chunkTo;
      cursor = chunkTo;
      tripFault('between-chunks');
    }
    return { completedTo, read, spent, cursor: furthest };
  }

  /**
   * Where this device's window starts.
   *
   * Waiting for recovery (`pending_since`): from the moment it started waiting, because that is the
   * whole point - an outage longer than the retention must still be recovered whole. Otherwise from
   * just before its last successful read, and never further back than the retention, which is all
   * Traccar still holds.
   */
  /** Where a repair resumes this device: after what it already re-verified in this same range. */
  private repairStart(state: DeviceState, windowFrom: Date, session: string): Date {
    // Only this same repair's own traversal is resumable. A position left by an earlier repair - even
    // over the identical range - is not evidence about the rows in it now, so it is ignored and the
    // range is read again. That is what makes a second repair able to find damage the first did not.
    const sameRun = state.repairSession === session && state.repairFrom?.getTime() === windowFrom.getTime();
    if (sameRun && state.repairTo && state.repairTo > windowFrom) return state.repairTo;
    return windowFrom;
  }

  /** Where a backfill resumes this device: after what it already finished, never before the window. */
  private backfillStart(state: DeviceState, windowFrom: Date): Date {
    // Progress only counts for the window it was recorded for. Asked for a different window - an
    // older one after a newer one, say - the device starts at that window's start and is read again,
    // rather than reporting success for a window nobody read.
    const sameWindow = state.backfillFrom?.getTime() === windowFrom.getTime();
    if (sameWindow && state.backfillTo && state.backfillTo > windowFrom) return state.backfillTo;
    return windowFrom;
  }

  private windowStart(state: DeviceState, earliest: Date): Date {
    if (state.pendingSince) return state.pendingSince;
    // The cursor is the resume point: its own serverTime minus the overlap, so a row committed with
    // the same millisecond is re-read rather than missed.
    //
    // The retention floor does NOT apply to a device that has a cursor. `earliest` is the window this
    // service is willing to read for a device it has never seen - a year of history for a new device is
    // not a recovery, it is a stampede. A device with a cursor is different: its cursor is where its
    // last proven row is, and if a protocol was switched off for a month the rows of that month are
    // still in Traccar and still have no receipt. Starting at the floor would walk past them for good,
    // which is exactly the "we lost data because someone pressed suspend" this work exists to prevent.
    // The pass is still bounded: the page cap, the per-device allowance and the budget all apply, and
    // progress is saved, so a month of history arrives over several passes instead of one.
    if (state.cursorServerTime) return new Date(state.cursorServerTime.getTime() - this.config.replay.overlapMs);
    // `last_to` is the fallback for a device that has progress from before the cursor existed.
    if (state.lastTo) {
      const overlap = new Date(state.lastTo.getTime() - this.config.replay.overlapMs);
      return overlap > earliest ? overlap : earliest;
    }
    return earliest;
  }

  private async ingestPositions(
    positions: Awaited<ReturnType<TraccarClient['positions']>>,
    imei: string,
    deviceId: string,
    from: Date,
    to: Date,
    summary: ReplaySummary,
    cursorFrom: ReplayCursor | null,
  ): Promise<{
    submitted: number;
    stored: number;
    duplicate: number;
    rejected: number;
    replies: number;
    unreadable: number;
    alreadyRead: number;
    cursor: ReplayCursor | null;
    rejections: Rejection[];
  }> {
    const counts = { submitted: 0, stored: 0, duplicate: 0, rejected: 0, replies: 0, unreadable: 0, alreadyRead: 0 };
    let furthest: ReplayCursor | null = null;
    // Traccar returns a window, not a stream in cursor order, so it is ordered here before anything
    // is skipped or counted: the cursor is only meaningful if the rows are walked in its order.
    const ascending = [...positions].sort((a, b) => {
      const at = a.serverTime ? new Date(a.serverTime).getTime() : Number.POSITIVE_INFINITY;
      const bt = b.serverTime ? new Date(b.serverTime).getTime() : Number.POSITIVE_INFINITY;
      if (at !== bt) return at < bt ? -1 : 1;
      return (a.id ?? 0) - (b.id ?? 0);
    });
    const chunkRejections = new Map<string, Rejection>();
    let batch: ForwardRecord[] = [];
    let answers: ForwardReply[] = [];
    const flush = async (): Promise<void> => {
      // The answers go first, through their own writer: a reply that cannot be stored is a lost line in
      // the command log, never a lost position, so its failure cannot take the batch with it.
      if (answers.length > 0) {
        const pending = answers;
        answers = [];
        try {
          const saved = await this.replies.save(pending);
          if (saved.duplicate > 0) this.log.log(`${imei}: ${saved.duplicate} answer(s) were already stored`);
        } catch (error) {
          this.log.warn(`${imei}: ${pending.length} answer(s) were not stored: ${(error as Error).message}`);
        }
      }
      if (batch.length === 0) return;
      const outcome = await this.ingest.ingest(batch, 'replay');
      counts.submitted += outcome.received;
      counts.stored += outcome.stored;
      counts.duplicate += outcome.duplicate;
      for (const rejected of outcome.rejected) {
        // Counted per record, not per reason: the pipeline reports how many records it refused.
        counts.rejected += rejected.records;
        // Written down with its reason before the device's progress may move past this window.
        const key = `${deviceId}|${rejected.reason}`;
        const existing = chunkRejections.get(key);
        if (existing) existing.records += rejected.records;
        else chunkRejections.set(key, { deviceId, reason: rejected.reason, records: rejected.records, from, to });
      }
      batch = [];
    };
    for (const position of ascending) {
      // At or before the cursor: an earlier run read this row. Re-submitting it would only find the
      // duplicate the fingerprint already prevents, so it is counted and skipped.
      if (cursorFrom && compareCursor(position, cursorFrom) <= 0) {
        counts.alreadyRead++;
        continue;
      }
      const reading = readForwardRow(position, undefined, imei);
      if (reading.kind === 'reply') {
        // An answer is accounted for, and the cursor follows it: re-reading the row next pass would only
        // find the same answer again. It is never a position and never a rejection.
        answers.push(reading.reply);
        counts.replies++;
        if (position.serverTime && typeof position.id === 'number' && position.id > 0) {
          furthest = maxCursor(furthest, { serverTime: new Date(position.serverTime), positionId: BigInt(position.id) });
        }
        if (answers.length >= BATCH) await flush();
        continue;
      }
      if (reading.kind === 'rejected') {
        counts.unreadable++;
        const key = `${deviceId}|unreadable:${reading.reason}`;
        const existing = chunkRejections.get(key);
        if (existing) existing.records++;
        else chunkRejections.set(key, { deviceId, reason: `unreadable:${reading.reason}`, records: 1, from, to });
        continue;
      }
      batch.push(reading.record);
      // The cursor follows the row that was handed to the pipeline, whether it lands as a new row or
      // as a duplicate: both mean this row is accounted for. A row with no serverTime or no id cannot
      // be placed in the order, so it never moves the cursor.
      if (position.serverTime && typeof position.id === 'number' && position.id > 0) {
        furthest = maxCursor(furthest, { serverTime: new Date(position.serverTime), positionId: BigInt(position.id) });
      }
      if (batch.length >= BATCH) await flush();
    }
    await flush();
    summary.submitted += counts.submitted;
    summary.stored += counts.stored;
    summary.duplicate += counts.duplicate;
    summary.rejected += counts.rejected;
    summary.replies += counts.replies;
    summary.unreadable += counts.unreadable;
    summary.alreadyRead += counts.alreadyRead;
    return { ...counts, cursor: furthest, rejections: [...chunkRejections.values()] };
  }

  /**
   * Writes one device's position, and nothing else.
   *
   * Called after every accounted chunk, never in the same statement as the inserts: the data is
   * committed first, so a checkpoint can only lag behind what is stored.
   */
  private async saveCheckpoint(
    deviceId: string,
    at: Date,
    backfillFrom: Date | null,
    rejections: Rejection[],
    repairFrom: Date | null,
    repairSession: string | null,
    cursor: ReplayCursor | null,
  ): Promise<void> {
    // The refused records and the checkpoint land together: a checkpoint that moved without its
    // rejections would walk past records nobody wrote down, which is the one thing it must not do.
    await this.prisma.$transaction(async (tx) => {
      if (rejections.length > 0) await this.writeRejections(tx, rejections);
      await this.writeCheckpoint(tx, deviceId, at, backfillFrom, repairFrom, repairSession, cursor);
    });
  }

  private async writeCheckpoint(
    tx: Prisma.TransactionClient,
    deviceId: string,
    at: Date,
    backfillFrom: Date | null,
    repairFrom: Date | null,
    repairSession: string | null,
    cursor: ReplayCursor | null,
  ): Promise<void> {
    if (repairFrom !== null) {
      // Repair's own position: it never reads or writes the other two operations' progress.
      await tx.$executeRaw`
        INSERT INTO device_replay_state (device_id, repair_from, repair_to, repair_session, updated_at)
        VALUES (${deviceId}::uuid, ${repairFrom.toISOString()}::timestamptz, ${at.toISOString()}::timestamptz, ${repairSession}, now())
        ON CONFLICT (device_id) DO UPDATE
          SET repair_to = CASE
                WHEN device_replay_state.repair_from = EXCLUDED.repair_from
                  AND device_replay_state.repair_session IS NOT DISTINCT FROM EXCLUDED.repair_session
                  THEN GREATEST(COALESCE(device_replay_state.repair_to, EXCLUDED.repair_to), EXCLUDED.repair_to)
                ELSE EXCLUDED.repair_to
              END,
              repair_from = EXCLUDED.repair_from,
              repair_session = EXCLUDED.repair_session,
              updated_at = now()`;
      return;
    }
    if (backfillFrom === null) {
      const cursorTime = cursor?.serverTime ? cursor.serverTime.toISOString() : null;
      const cursorId = cursor?.positionId === null || cursor?.positionId === undefined ? null : String(cursor.positionId);
      // The cursor only ever moves forward: two processes replaying one device must not let the
      // slower one pull the resume point back. A NULL cursor (a chunk with no orderable row) leaves
      // the stored one alone.
      await tx.$executeRaw`
        INSERT INTO device_replay_state (device_id, last_to, cursor_server_time, cursor_position_id, updated_at)
        VALUES (${deviceId}::uuid, ${at.toISOString()}::timestamptz, ${cursorTime}::timestamptz, ${cursorId}::bigint, now())
        ON CONFLICT (device_id) DO UPDATE
          SET last_to = GREATEST(COALESCE(device_replay_state.last_to, EXCLUDED.last_to), EXCLUDED.last_to),
              cursor_server_time = COALESCE(
                CASE WHEN ROW(COALESCE(EXCLUDED.cursor_server_time, '-infinity'::timestamptz), COALESCE(EXCLUDED.cursor_position_id, -1))
                          > ROW(COALESCE(device_replay_state.cursor_server_time, '-infinity'::timestamptz), COALESCE(device_replay_state.cursor_position_id, -1))
                     THEN EXCLUDED.cursor_server_time END,
                device_replay_state.cursor_server_time),
              cursor_position_id = COALESCE(
                CASE WHEN ROW(COALESCE(EXCLUDED.cursor_server_time, '-infinity'::timestamptz), COALESCE(EXCLUDED.cursor_position_id, -1))
                          > ROW(COALESCE(device_replay_state.cursor_server_time, '-infinity'::timestamptz), COALESCE(device_replay_state.cursor_position_id, -1))
                     THEN EXCLUDED.cursor_position_id END,
                device_replay_state.cursor_position_id),
              pending_since = NULL,
              last_error = NULL,
              updated_at = now()`;
      return;
    }
    await tx.$executeRaw`
      INSERT INTO device_replay_state (device_id, backfill_from, backfill_to, updated_at)
      VALUES (${deviceId}::uuid, ${backfillFrom.toISOString()}::timestamptz, ${at.toISOString()}::timestamptz, now())
      ON CONFLICT (device_id) DO UPDATE
        SET backfill_to = CASE
              WHEN device_replay_state.backfill_from = EXCLUDED.backfill_from
                THEN GREATEST(COALESCE(device_replay_state.backfill_to, EXCLUDED.backfill_to), EXCLUDED.backfill_to)
              ELSE EXCLUDED.backfill_to
            END,
            backfill_from = EXCLUDED.backfill_from,
            updated_at = now()`;
  }

  private async readStates(): Promise<Map<string, DeviceState>> {
    const rows = await this.prisma.deviceReplayState.findMany({
      select: {
        deviceId: true,
        lastTo: true,
        cursorServerTime: true,
        cursorPositionId: true,
        pendingSince: true,
        backfillTo: true,
        backfillFrom: true,
        repairTo: true,
        repairFrom: true,
        repairSession: true,
      },
    });
    return new Map(
      rows.map((r) => [
        r.deviceId,
        {
          lastTo: r.lastTo,
          cursorServerTime: r.cursorServerTime,
          cursorPositionId: r.cursorPositionId,
          pendingSince: r.pendingSince,
          backfillTo: r.backfillTo,
          backfillFrom: r.backfillFrom,
          repairTo: r.repairTo,
          repairFrom: r.repairFrom,
          repairSession: r.repairSession,
        },
      ]),
    );
  }

  /**
   * Writes every device's progress in a handful of statements rather than one per device: at a few
   * thousand devices a per-row round trip is the difference between a fast tick and a slow one.
   *
   * `GREATEST` on the success path keeps a slower, older run from moving a device backwards when two
   * processes replay the same fleet at once. On the failure path the device keeps the progress it did
   * make and its window reopens exactly there, so nothing is read twice and nothing is skipped.
   */
  private async saveProgress(
    done: Array<{ deviceId: string; to: Date; cursor: ReplayCursor | null }>,
    stuck: Array<{ deviceId: string; error: string; from: Date; completedTo: Date | null }>,
    rejections: Map<string, Rejection>,
    backfillFrom: Date | null,
  ): Promise<void> {
    // One transaction: a device's progress and the records it refused to store land together or not
    // at all. A half-written pair would let the cursor move past records nobody wrote down.
    await this.prisma.$transaction(async (tx) => {
      await this.writeProgress(tx, done, stuck, rejections, backfillFrom);
    });
  }

  private async writeProgress(
    tx: Prisma.TransactionClient,
    done: Array<{ deviceId: string; to: Date; cursor: ReplayCursor | null }>,
    stuck: Array<{ deviceId: string; error: string; from: Date; completedTo: Date | null }>,
    rejections: Map<string, Rejection>,
    backfillFrom: Date | null,
  ): Promise<void> {
    if (done.length > 0) {
      const ids = done.map((d) => d.deviceId);
      const times = done.map((d) => d.to.toISOString());
      if (backfillFrom === null) {
        // The cursor travels with the progress, in the same statement: a device whose last_to moved
        // but whose cursor did not would re-read the same chunk on every run.
        const cursorTimes = done.map((d) => d.cursor?.serverTime?.toISOString() ?? null);
        const cursorIds = done.map((d) => (d.cursor?.positionId === null || d.cursor?.positionId === undefined ? null : String(d.cursor.positionId)));
        await tx.$executeRaw`
          INSERT INTO device_replay_state (device_id, last_to, cursor_server_time, cursor_position_id, updated_at)
          SELECT x.device_id, x.last_to, x.cursor_server_time, x.cursor_position_id::bigint, now()
          FROM unnest(${ids}::uuid[], ${times}::timestamptz[], ${cursorTimes}::timestamptz[], ${cursorIds}::text[])
            AS x(device_id, last_to, cursor_server_time, cursor_position_id)
          ON CONFLICT (device_id) DO UPDATE
            SET last_to = GREATEST(COALESCE(device_replay_state.last_to, EXCLUDED.last_to), EXCLUDED.last_to),
                cursor_server_time = COALESCE(
                  CASE WHEN ROW(COALESCE(EXCLUDED.cursor_server_time, '-infinity'::timestamptz), COALESCE(EXCLUDED.cursor_position_id, -1))
                            > ROW(COALESCE(device_replay_state.cursor_server_time, '-infinity'::timestamptz), COALESCE(device_replay_state.cursor_position_id, -1))
                       THEN EXCLUDED.cursor_server_time END,
                  device_replay_state.cursor_server_time),
                cursor_position_id = COALESCE(
                  CASE WHEN ROW(COALESCE(EXCLUDED.cursor_server_time, '-infinity'::timestamptz), COALESCE(EXCLUDED.cursor_position_id, -1))
                            > ROW(COALESCE(device_replay_state.cursor_server_time, '-infinity'::timestamptz), COALESCE(device_replay_state.cursor_position_id, -1))
                       THEN EXCLUDED.cursor_position_id END,
                  device_replay_state.cursor_position_id),
                pending_since = NULL,
                last_error = NULL,
                updated_at = now()`;
      } else {
        // A backfill records its own progress and leaves the steady-state cursor alone.
        await tx.$executeRaw`
          INSERT INTO device_replay_state (device_id, backfill_from, backfill_to, updated_at)
          SELECT x.device_id, ${backfillFrom.toISOString()}::timestamptz, x.backfill_to, now()
          FROM unnest(${ids}::uuid[], ${times}::timestamptz[]) AS x(device_id, backfill_to)
          ON CONFLICT (device_id) DO UPDATE
            SET backfill_to = CASE
                  WHEN device_replay_state.backfill_from = EXCLUDED.backfill_from
                    THEN GREATEST(COALESCE(device_replay_state.backfill_to, EXCLUDED.backfill_to), EXCLUDED.backfill_to)
                  ELSE EXCLUDED.backfill_to
                END,
                backfill_from = EXCLUDED.backfill_from,
                updated_at = now()`;
      }
    }
    for (const row of stuck) {
      // Row by row: failures are the exception, and each one has its own starting point.
      if (backfillFrom !== null) {
        // A failed backfill device keeps its backfill position and leaves the steady-state cursor
        // completely alone: an operator's window must not open a gap in the periodic replay.
        await tx.$executeRaw`
          INSERT INTO device_replay_state (device_id, backfill_from, backfill_to, updated_at)
          VALUES (${row.deviceId}::uuid, ${backfillFrom.toISOString()}::timestamptz, ${row.completedTo?.toISOString() ?? null}::timestamptz, now())
          ON CONFLICT (device_id) DO UPDATE
            SET backfill_to = CASE
                  WHEN device_replay_state.backfill_from = EXCLUDED.backfill_from
                    THEN COALESCE(EXCLUDED.backfill_to, device_replay_state.backfill_to)
                  ELSE EXCLUDED.backfill_to
                END,
                backfill_from = EXCLUDED.backfill_from,
                updated_at = now()`;
        continue;
      }
      const pendingFrom = row.completedTo ?? row.from;
      await tx.$executeRaw`
        INSERT INTO device_replay_state (device_id, last_to, pending_since, last_error, updated_at)
        VALUES (${row.deviceId}::uuid, ${row.completedTo?.toISOString() ?? null}::timestamptz, ${pendingFrom.toISOString()}::timestamptz, ${row.error}, now())
        ON CONFLICT (device_id) DO UPDATE
          SET last_to = COALESCE(EXCLUDED.last_to, device_replay_state.last_to),
              pending_since = EXCLUDED.pending_since,
              last_error = EXCLUDED.last_error,
              updated_at = now()`;
    }
    if (rejections.size > 0) {
      await this.writeRejections(tx, [...rejections.values()]);
    }
  }

  /** The refused records, written with their reasons. Shared by the chunk checkpoint and the flush. */
  private async writeRejections(tx: Prisma.TransactionClient, rows: Rejection[]): Promise<void> {
    {
      const ids = rows.map((r) => r.deviceId);
      const reasons = rows.map((r) => r.reason);
      const counts = rows.map((r) => r.records);
      const froms = rows.map((r) => r.from.toISOString());
      const tos = rows.map((r) => r.to.toISOString());
      await tx.$executeRaw`
        INSERT INTO replay_rejections (device_id, reason, records, window_from, window_to, first_seen, last_seen)
        SELECT x.device_id, x.reason, x.records, x.window_from, x.window_to, now(), now()
        FROM unnest(${ids}::uuid[], ${reasons}::text[], ${counts}::int[], ${froms}::timestamptz[], ${tos}::timestamptz[])
          AS x(device_id, reason, records, window_from, window_to)
        ON CONFLICT (device_id, reason) DO UPDATE
          SET records = replay_rejections.records + EXCLUDED.records,
              window_from = LEAST(replay_rejections.window_from, EXCLUDED.window_from),
              window_to = GREATEST(replay_rejections.window_to, EXCLUDED.window_to),
              last_seen = now()`;
    }
  }
}

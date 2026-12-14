import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { DeviceRepo } from '../persistence/device-repo.service';
import { PrismaService } from '../persistence/prisma.service';
import { forwardConfig, ForwardConfig } from './forward.config';
import { ForwardIngest } from './forward-ingest.service';
import { TraccarClient } from './traccar-client';
import { ForwardRecord, toForwardRecord } from './traccar-payload';

export interface ReplaySummary {
  from: string;
  to: string;
  /** Devices read this run. */
  devices: number;
  /** Devices skipped because Traccar has no id for them yet; their recovery window stays open. */
  unmappedDevices: number;
  /** Positions Traccar returned for the windows read. */
  read: number;
  /** Records we handed to the ingest pipeline. */
  submitted: number;
  /** New rows. */
  stored: number;
  /** Records our database already had. */
  duplicate: number;
  /** Positions whose device is not registered on our side, so the pipeline refused them. */
  unregistered: number;
  /** Positions that could not be read into a record. */
  unreadable: number;
  /** Devices whose read failed. Only those devices' own progress is held back. */
  failedDevices: number;
  /** Whether per-device progress was written after this run. */
  progressSaved: boolean;
}

/** How many records go to one database write. */
const BATCH = 500;
/** Devices read in parallel. Traccar is one process on the same host; this keeps it busy, not flooded. */
const CONCURRENCY = 4;

interface DeviceState {
  lastTo: Date | null;
  pendingSince: Date | null;
}

/**
 * Sends the positions our API never received.
 *
 * Traccar is a buffer, not a source of truth: this reads what it stored inside the retention window
 * and pushes the ones missing from our database through the same pipeline the live forwarder uses.
 * It is safe to run as often as you like and from more than one process at once, because every write
 * is idempotent at the database: the record's fingerprint and Traccar's position id both make a
 * repeat an `ON CONFLICT DO NOTHING`.
 *
 * Progress is per device, in `device_replay_state`. A fleet-wide cursor would let one device hold
 * everybody back: a device with no Traccar id cannot be read at all, and a single cursor would make
 * the other 499 re-read the same window on every run. Here each device advances on its own, an
 * unlinked device keeps its own recovery window open (`pending_since`), and a device whose read fails
 * only holds its own cursor. A restart resumes from the rows in the database, not from memory.
 */
@Injectable()
export class ReplayService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(ReplayService.name);
  private readonly config: ForwardConfig = forwardConfig();
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly ingest: ForwardIngest,
    private readonly client: TraccarClient,
    private readonly devices: DeviceRepo,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    if (!this.config.replay.enabled) {
      this.log.log('Replay off: TRACCAR_TOKEN is not set');
      return;
    }
    // The first run waits a moment: on a restart the forwarder may be reconnecting at the same time.
    setTimeout(() => this.schedule(), 10_000).unref();
    this.timer = setInterval(() => this.schedule(), this.config.replay.intervalMs);
    this.timer.unref();
    this.log.log(
      `Replay every ${this.config.replay.intervalMs / 1000}s, per device, lookback ${this.config.replay.lookbackMs / 60_000} minutes`,
    );
  }

  onApplicationShutdown(): void {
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
   * Without arguments every device continues from its own stored progress. With `from` and `to` it is
   * a historical recovery over exactly that window, for every device, regardless of where the normal
   * replay has got to - which is what an outage needs, because the normal progress may already have
   * walked past the window. `advanceCursor` decides whether such a run also moves each device's
   * stored progress; a historical recovery leaves it alone by default.
   */
  async run(options: { from?: Date; to?: Date; advanceCursor?: boolean } = {}): Promise<ReplaySummary> {
    const to = options.to ?? new Date();
    const explicit = options.from !== undefined;
    const saveProgress = explicit ? options.advanceCursor === true : options.advanceCursor !== false;
    const summary: ReplaySummary = {
      from: options.from?.toISOString() ?? '',
      to: to.toISOString(),
      devices: 0,
      unmappedDevices: 0,
      read: 0,
      submitted: 0,
      stored: 0,
      duplicate: 0,
      unregistered: 0,
      unreadable: 0,
      failedDevices: 0,
      progressSaved: false,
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
      summary.devices = work.length;
      summary.unmappedDevices = unmapped.length;

      const states = await this.readStates();
      const done: Array<{ deviceId: string; to: Date }> = [];
      // A device that could not be read keeps the start of the window it missed, not the moment the
      // failure was noticed: the next attempt has to begin where this one would have.
      const stuck: Array<{ deviceId: string; error: string; from: Date }> = [];
      const earliest = new Date(to.getTime() - this.config.replay.lookbackMs);

      // An unmapped device is not skipped silently: it is recorded as waiting for recovery from the
      // start of the window it could not be read over, so its positions are still there to recover
      // when the id arrives - even if that is several runs later.
      for (const device of unmapped) {
        stuck.push({ deviceId: device.id, error: 'no Traccar device id', from: options.from ?? earliest });
      }
      for (let i = 0; i < work.length; i += CONCURRENCY) {
        const slice = work.slice(i, i + CONCURRENCY);
        await Promise.all(
          slice.map(async (device) => {
            const state = states.get(device.id) ?? { lastTo: null, pendingSince: null };
            const from = explicit ? (options.from as Date) : this.windowStart(state, earliest);
            try {
              const positions = await this.client.positions(device.traccarDeviceId, from, to);
              summary.read += positions.length;
              if (positions.length > 0) await this.ingestPositions(positions, device.imei, summary);
              done.push({ deviceId: device.id, to });
            } catch (err) {
              // One device's failure is its own: the others keep their progress and the run continues.
              summary.failedDevices++;
              stuck.push({ deviceId: device.id, error: (err as Error).message.slice(0, 200), from });
              this.log.warn(`Replay could not read device ${device.imei}: ${(err as Error).message}`);
            }
          }),
        );
      }

      if (saveProgress) {
        await this.saveProgress(done, stuck);
        summary.progressSaved = true;
      }
      this.log.log(
        `Replay ${summary.to}: ${summary.devices} device(s) read, ${summary.unmappedDevices} waiting for a Traccar id, ` +
          `read ${summary.read}, stored ${summary.stored}, already had ${summary.duplicate}, ` +
          `${summary.failedDevices} failed (${Date.now() - started} ms)`,
      );
      return summary;
    } finally {
      this.running = false;
    }
  }

  /**
   * Where this device's window starts.
   *
   * Waiting for recovery (`pending_since`): from the moment it started waiting, without the lookback
   * cap, because that is the whole point - an outage longer than the lookback must still be recovered
   * whole. Otherwise from just before its last successful read, capped at the lookback so a long-idle
   * device cannot turn one tick into a full retention scan.
   */
  private windowStart(state: DeviceState, earliest: Date): Date {
    if (state.pendingSince) return state.pendingSince;
    if (state.lastTo) {
      const overlap = new Date(state.lastTo.getTime() - this.config.replay.overlapMs);
      return overlap > earliest ? overlap : earliest;
    }
    return earliest;
  }

  private async ingestPositions(
    positions: Awaited<ReturnType<TraccarClient['positions']>>,
    imei: string,
    summary: ReplaySummary,
  ): Promise<void> {
    let batch: ForwardRecord[] = [];
    const flush = async (): Promise<void> => {
      if (batch.length === 0) return;
      const outcome = await this.ingest.ingest(batch);
      summary.submitted += outcome.received;
      summary.stored += outcome.stored;
      summary.duplicate += outcome.duplicate;
      summary.unregistered += outcome.rejected.filter((r) => r.reason === 'unregistered').length;
      batch = [];
    };
    for (const position of positions) {
      const record = toForwardRecord(position, undefined, imei);
      if (typeof record === 'string') {
        summary.unreadable++;
        continue;
      }
      batch.push(record);
      if (batch.length >= BATCH) await flush();
    }
    await flush();
  }

  private async readStates(): Promise<Map<string, DeviceState>> {
    const rows = await this.prisma.deviceReplayState.findMany({
      select: { deviceId: true, lastTo: true, pendingSince: true },
    });
    return new Map(rows.map((r) => [r.deviceId, { lastTo: r.lastTo, pendingSince: r.pendingSince }]));
  }

  /**
   * Writes each device's progress in two statements rather than one per device: at a few thousand
   * devices a per-row round trip is the difference between a fast tick and a slow one.
   *
   * `GREATEST` on the success path keeps a slower, older run from moving a device backwards when two
   * processes replay the same fleet at once. On the failure path `pending_since` is only set if it is
   * not already set, so the window keeps its original start however many runs fail in a row.
   */
  private async saveProgress(
    done: Array<{ deviceId: string; to: Date }>,
    stuck: Array<{ deviceId: string; error: string; from: Date }>,
  ): Promise<void> {
    if (done.length > 0) {
      const ids = done.map((d) => d.deviceId);
      const times = done.map((d) => d.to);
      await this.prisma.$executeRaw`
        INSERT INTO device_replay_state (device_id, last_to, updated_at)
        SELECT x.device_id, x.last_to, now()
        FROM unnest(${ids}::uuid[], ${times}::timestamptz[]) AS x(device_id, last_to)
        ON CONFLICT (device_id) DO UPDATE
          SET last_to = GREATEST(COALESCE(device_replay_state.last_to, EXCLUDED.last_to), EXCLUDED.last_to),
              pending_since = NULL,
              last_error = NULL,
              updated_at = now()`;
    }
    if (stuck.length > 0) {
      const ids = stuck.map((d) => d.deviceId);
      const errors = stuck.map((d) => d.error);
      const froms = stuck.map((d) => d.from);
      await this.prisma.$executeRaw`
        INSERT INTO device_replay_state (device_id, pending_since, last_error, updated_at)
        SELECT x.device_id, x.pending_since, x.last_error, now()
        FROM unnest(${ids}::uuid[], ${froms}::timestamptz[], ${errors}::text[]) AS x(device_id, pending_since, last_error)
        ON CONFLICT (device_id) DO UPDATE
          SET pending_since = LEAST(COALESCE(device_replay_state.pending_since, EXCLUDED.pending_since), EXCLUDED.pending_since),
              last_error = EXCLUDED.last_error,
              updated_at = now()`;
    }
  }
}

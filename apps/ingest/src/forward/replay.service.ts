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
  /** Devices Traccar knows about. */
  devices: number;
  /** Positions Traccar returned for the window. */
  read: number;
  /** Records we handed to the ingest pipeline. */
  submitted: number;
  /** New rows. */
  stored: number;
  /** Records our database already had. */
  duplicate: number;
  /** Positions whose device Traccar knows and we do not. */
  unknownDevice: number;
  /** Positions that could not be read into a record. */
  unreadable: number;
  /** Devices whose read failed; the cursor does not advance past them. */
  failedDevices: number;
}

/** How many records go to one database write. */
const BATCH = 500;
/** Devices read in parallel. Traccar is one process on the same host; this keeps it busy, not flooded. */
const CONCURRENCY = 4;

/**
 * Sends the positions our API never received.
 *
 * Traccar is a buffer, not a source of truth: this reads what it stored inside the retention window
 * and pushes the ones missing from our database through the same pipeline the live forwarder uses.
 * It is safe to run as often as you like and from more than one process at once, because every write
 * is idempotent: the record's fingerprint and Traccar's position id both make a repeat a no-op.
 *
 * The cursor is durable (replay_state), so a restart continues where the last successful run ended.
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
    this.log.log(`Replay every ${this.config.replay.intervalMs / 1000}s over ${this.config.replay.lookbackMs / 60_000} minutes`);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * A scheduled run must never produce an unhandled rejection: a Traccar restart or a database blip
   * is expected, and the next tick retries the same window because the cursor did not move.
   */
  private schedule(): void {
    this.run().catch((err: Error) => this.log.error(`Replay run failed: ${err.message}`));
  }

  /**
   * One pass over [from, to]. Without arguments it starts just before the stored cursor, and never
   * further back than the configured lookback, so a stale cursor cannot turn a restart into a full
   * read of the retention window.
   */
  async run(options: { from?: Date; to?: Date } = {}): Promise<ReplaySummary> {
    const to = options.to ?? new Date();
    const earliest = new Date(to.getTime() - this.config.replay.lookbackMs);
    const cursor = await this.readCursor();
    const overlapStart = cursor ? new Date(cursor.getTime() - this.config.replay.overlapMs) : earliest;
    const from = options.from ?? (overlapStart > earliest ? overlapStart : earliest);

    const summary: ReplaySummary = {
      from: from.toISOString(),
      to: to.toISOString(),
      devices: 0,
      read: 0,
      submitted: 0,
      stored: 0,
      duplicate: 0,
      unknownDevice: 0,
      unreadable: 0,
      failedDevices: 0,
    };
    if (!this.config.replay.enabled) return summary;
    if (this.running) {
      // The run in flight already covers this window; the next tick picks up from its cursor.
      this.log.debug('Replay skipped: the previous run has not finished');
      return summary;
    }

    this.running = true;
    const started = Date.now();
    try {
      // The work list comes from our own database: Traccar's device list endpoint answers 400 for a
      // service-account token on 6.18.1 (integer overflow in its query builder), and our ids are the
      // stable ones anyway. A device with no Traccar id has never been forwarded, so it has nothing
      // to replay.
      const work = await this.devices.listForReplay();
      summary.devices = work.length;
      for (let i = 0; i < work.length; i += CONCURRENCY) {
        const slice = work.slice(i, i + CONCURRENCY);
        await Promise.all(
          slice.map(async ({ imei, traccarDeviceId }) => {
            try {
              const positions = await this.client.positions(traccarDeviceId, from, to);
              summary.read += positions.length;
              if (positions.length > 0) await this.ingestPositions(positions, imei, summary);
            } catch (err) {
              summary.failedDevices++;
              this.log.warn(`Replay could not read device ${imei}: ${(err as Error).message}`);
            }
          }),
        );
      }
      if (summary.failedDevices === 0) await this.writeCursor(to);
      else this.log.warn(`Replay left the cursor at ${cursor?.toISOString() ?? 'the lookback start'}: ${summary.failedDevices} device(s) failed`);
      this.log.log(
        `Replay ${summary.from} to ${summary.to}: ${summary.devices} device(s), read ${summary.read}, stored ${summary.stored}, ` +
          `already had ${summary.duplicate}, unreadable ${summary.unreadable} (${Date.now() - started} ms)`,
      );
      return summary;
    } finally {
      this.running = false;
    }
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

  private async readCursor(): Promise<Date | null> {
    try {
      const row = await this.prisma.replayState.findUnique({ where: { id: 'default' } });
      return row?.lastTo ?? null;
    } catch (err) {
      // A missing table (an old database) must not stop the replay: it falls back to the lookback.
      this.log.warn(`No replay cursor, starting from the lookback: ${(err as Error).message}`);
      return null;
    }
  }

  private async writeCursor(lastTo: Date): Promise<void> {
    await this.prisma.replayState.upsert({
      where: { id: 'default' },
      create: { id: 'default', lastTo },
      update: { lastTo },
    });
  }
}

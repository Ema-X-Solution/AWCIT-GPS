import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/** How long marks are collected before one notification is sent. */
export const SEEN_FLUSH_MS = 1_000;
/**
 * Devices per notification. A `pg_notify` payload is capped at 8000 bytes, and a fleet that comes back
 * from an outage marks hundreds of devices in one second: without a bound the message would be dropped
 * by the database and the screens would keep the old "last contact" for good.
 */
export const SEEN_MAX_PER_MESSAGE = 40;
/** Retries before the interval stops growing. The entries are never dropped, whatever this reaches. */
export const SEEN_MAX_BACKOFF_STEPS = 6;
/** The slow interval a batch keeps trying at once it has used its backoff steps. */
export const SEEN_RETRY_CEILING_MS = 60_000;

export interface DeviceSeen {
  at: Date;
  /** True once a live connection delivered a valid fix. Sticky: it never goes back to false. */
  validFix: boolean;
}

/** Keeps the later time per device, and remembers a valid fix once one has been seen. */
function mergeInto(target: Map<string, DeviceSeen>, id: string, seen: DeviceSeen): void {
  const existing = target.get(id);
  if (!existing) {
    target.set(id, seen);
    return;
  }
  target.set(id, {
    at: seen.at > existing.at ? seen.at : existing.at,
    validFix: existing.validFix || seen.validFix,
  });
}

/**
 * Announces that a device reported, at most once a second.
 *
 * A tracker sends every few seconds and a fleet sends constantly, so one notification per packet would
 * turn a push channel into a flood the api then fans out to every open screen. The marks are collected
 * here and sent as one message per second, which is the resolution the "last contact" column actually
 * has: it is drawn to the minute.
 *
 * Only a live connection marks a device - `DeviceRepo.touch` is called on that path alone - so a
 * replay never appears here, however many rows it stores.
 *
 * A notification is a screen updating a column. It is not part of storing a position, and it must
 * never be able to stop one: `mark` does not wait for anything, `flush` never rejects, and a batch that
 * could not be sent is kept and retried rather than dropped. The alternative - a rejected promise
 * escaping the timer - takes the ingest process down over a column.
 */
@Injectable()
export class DeviceSeenNotifier implements OnApplicationShutdown {
  private readonly log = new Logger(DeviceSeenNotifier.name);
  /** Marked since the last attempt. */
  private readonly pending = new Map<string, DeviceSeen>();
  /** A batch that could not be sent, kept until it can be. */
  private readonly unsent = new Map<string, DeviceSeen>();
  private timer?: NodeJS.Timeout;
  private attempts = 0;
  private flushing = false;

  constructor(private readonly prisma: PrismaService) {}

  /** Records that a device reported. Nothing is sent until the window closes. */
  mark(deviceId: string, at: Date, validFix = false): void {
    mergeInto(this.pending, deviceId, { at, validFix });
    this.schedule(SEEN_FLUSH_MS);
  }

  /**
   * Sends what is pending now, and never throws.
   *
   * Called by the timer, by the shutdown hook and by tests. What could not be sent goes back into
   * `unsent`, merged with anything marked meanwhile so the newest time per device survives, and the
   * next attempt carries it.
   */
  async flush(): Promise<void> {
    // A second caller (the timer firing while a slow send is still in flight) must not start a second
    // walk over the same marks. It does not lose them either: the `finally` below reschedules whatever
    // is still waiting, so a device that reports during a slow flush is not stranded until the next one.
    if (this.flushing) return;
    this.flushing = true;
    try {
      await this.sendPending();
    } finally {
      this.flushing = false;
      // Marks that arrived while the batch was in flight, or a batch that could not be sent, get their
      // own timer here. Without this the only thing that would send them is another mark.
      if (this.waiting() > 0) this.schedule(this.attempts > 0 ? this.retryDelayMs() : SEEN_FLUSH_MS);
    }
  }

  private async sendPending(): Promise<void> {
    // Everything waiting, with the latest time per device: a retry is not a second copy of a mark.
    const batch = new Map<string, DeviceSeen>();
    for (const [id, seen] of this.unsent) mergeInto(batch, id, seen);
    for (const [id, seen] of this.pending) mergeInto(batch, id, seen);
    this.unsent.clear();
    this.pending.clear();
    if (batch.size === 0) return;
    const entries = [...batch.entries()];
    try {
      for (let i = 0; i < entries.length; i += SEEN_MAX_PER_MESSAGE) {
        const slice = entries.slice(i, i + SEEN_MAX_PER_MESSAGE);
        try {
          await this.send(slice);
        } catch (err) {
          // This slice and everything after it were not sent. Keep them all, then report once.
          for (const [id, seen] of entries.slice(i)) mergeInto(this.unsent, id, seen);
          throw err;
        }
      }
      if (this.attempts > 0) this.log.log(`device updates are being delivered again after ${this.attempts} failed attempt(s)`);
      this.attempts = 0;
    } catch (err) {
      this.attempts += 1;
      this.log.warn(
        `could not announce ${this.unsent.size} device update(s) (attempt ${this.attempts}): ${(err as Error).message}; ` +
          'they are kept and retried, and positions are unaffected',
      );
    }
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    // One last attempt on the way out; a failure here is logged, never thrown into the shutdown.
    await this.flush();
  }

  /** How long to wait before the next attempt. Grows, then stays at the ceiling. */
  retryDelayMs(): number {
    const step = Math.min(this.attempts, SEEN_MAX_BACKOFF_STEPS);
    return Math.min(SEEN_FLUSH_MS * 2 ** step, SEEN_RETRY_CEILING_MS);
  }

  /** Entries waiting to be sent: pending marks plus batches a failed attempt could not deliver. */
  waiting(): number {
    return this.pending.size + this.unsent.size;
  }

  private schedule(delayMs: number): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, delayMs);
    // A pending notification must never hold the process open on shutdown; the shutdown hook flushes.
    this.timer.unref?.();
  }

  private send(slice: Array<[string, DeviceSeen]>): Promise<unknown> {
    const payload = JSON.stringify({
      devices: slice.map(([id, seen]) => ({
        id,
        lastSeenAt: seen.at.toISOString(),
        ...(seen.validFix ? { validFix: true } : {}),
      })),
    });
    return this.prisma.$executeRaw`SELECT pg_notify('device_updated', ${payload})`;
  }
}

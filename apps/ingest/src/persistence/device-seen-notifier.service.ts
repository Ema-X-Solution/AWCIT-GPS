import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/** How long marks are collected before one notification is sent. */
export const SEEN_FLUSH_MS = 1_000;
/**
 * Devices per notification. A `pg_notify` payload is capped at 8000 bytes, and a fleet that comes back
 * from an outage marks hundreds of devices in one second: without a bound the message would be dropped
 * by the database and the screens would keep the old "last contact" for good.
 */
export const SEEN_MAX_PER_MESSAGE = 40;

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
 */
@Injectable()
export class DeviceSeenNotifier implements OnApplicationShutdown {
  private readonly pending = new Map<string, Date>();
  private timer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService) {}

  /** Records that a device reported at `at`. Nothing is sent until the window closes. */
  mark(deviceId: string, at: Date): void {
    this.pending.set(deviceId, at);
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, SEEN_FLUSH_MS);
    // A pending notification must never hold the process open on shutdown; the shutdown hook flushes.
    this.timer.unref?.();
  }

  /** Sends what is pending now. Called by the timer, by tests, and on shutdown. */
  async flush(): Promise<void> {
    if (this.pending.size === 0) return;
    const entries = [...this.pending.entries()];
    this.pending.clear();
    for (let i = 0; i < entries.length; i += SEEN_MAX_PER_MESSAGE) {
      const slice = entries.slice(i, i + SEEN_MAX_PER_MESSAGE);
      const payload = JSON.stringify({
        devices: slice.map(([id, at]) => ({ id, lastSeenAt: at.toISOString() })),
      });
      await this.prisma.$executeRaw`SELECT pg_notify('device_updated', ${payload})`;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    await this.flush().catch(() => undefined);
  }
}

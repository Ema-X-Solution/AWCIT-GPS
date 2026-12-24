import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { ElectronClient } from './electron-client';
import { electronConfig, electronSettings } from './electron.config';
import { ElectronForwarder } from './electron-outbox';
import { PrismaElectronOutboxStore } from './prisma-electron-outbox.store';

/**
 * The worker that drains the Electron queue.
 *
 * Off unless `ELECTRON_ENABLED=1`, and transmitting nothing unless `ELECTRON_DRY_RUN=0` - the second
 * switch is the one that matters, because the queue fills up long before anyone means to send: a
 * position written while the flag is on is queued, and a dry run prints exactly what would have gone
 * out and marks it as such. That is how this integration is reviewed before a key exists.
 *
 * One pass at a time, never overlapping: two overlapping passes would claim disjoint rows (the claim
 * is safe), but they would also put two batches in flight against a partner that rate-limits failed
 * attempts, and the log would interleave two halves of one picture.
 */
@Injectable()
export class ElectronForwarderService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(ElectronForwarderService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  readonly forwarder: ElectronForwarder;

  constructor(store: PrismaElectronOutboxStore) {
    const settings = electronSettings();
    this.forwarder = new ElectronForwarder(
      { claim: (limit, now) => store.claim(limit, now, settings.lockSeconds), settle: (s, now) => store.settle(s, now), expire: (cutoff) => store.expire(cutoff) },
      new ElectronClient(settings),
      {
        batchMax: settings.batchMax,
        dryRun: settings.dryRun,
        logger: {
          log: (message: string) => this.log.log(message),
          warn: (message: string) => this.log.warn(message),
        },
      },
    );
  }

  onModuleInit(): void {
    if (!electronConfig.enabled) {
      this.log.log('Electron forwarding off (ELECTRON_ENABLED is not 1); no queue row is written and nothing is sent');
      return;
    }
    this.log.log(
      `Electron forwarding every ${electronConfig.intervalMs}ms, ${electronConfig.dryRun ? 'DRY RUN (nothing is transmitted)' : 'live'} ` +
        `to ${electronConfig.baseUrl}`,
    );
    this.timer = setInterval(() => void this.drainOnce(), electronConfig.intervalMs);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async drainOnce(): Promise<{ processed: number; failed: number } | null> {
    if (this.busy) return null;
    this.busy = true;
    try {
      const result = await this.forwarder.runOnce();
      const touched = result.sent + result.duplicates + result.failed + result.retried + result.dryRun;
      if (touched > 0) {
        this.log.log(
          `electron pass: claimed ${result.claimed}, sent ${result.sent}, duplicates ${result.duplicates}, ` +
            `failed ${result.failed}, retried ${result.retried}, dry-run ${result.dryRun}, expired ${result.expired}`,
        );
      }
      return { processed: touched, failed: result.failed };
    } catch (err) {
      // A pass that throws is a database or a code fault, not a partner answer: it is reported and the
      // next tick tries again. Nothing is lost, because the rows are still where the claim left them.
      this.log.warn(`electron pass failed: ${(err as Error).message}`);
      return null;
    } finally {
      this.busy = false;
    }
  }
}

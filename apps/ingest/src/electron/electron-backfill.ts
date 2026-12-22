/**
 * Queues the positions we already stored for the vehicles that are forwarded.
 *
 * This is what closes the gap after an outage, a key rotation or a switch that was off: the positions
 * are in our database, so they do not have to be rebuilt from the devices - they only have to be put
 * in the queue. The worker sends them; this command never talks to Electron itself, so it is safe to
 * run at any time, in any mode, against any environment.
 *
 *   node apps/ingest/dist/electron/electron-backfill.js
 *   node apps/ingest/dist/electron/electron-backfill.js --hours 6 --json
 *
 * The window is capped at the guide's 24 hours: an event older than that is refused by the partner
 * however it is sent, so queueing one would only fill the queue with rows that expire unread.
 *
 * Environment: DATABASE_URL, ELECTRON_BACKFILL_HOURS (default 24), ELECTRON_ENABLED (not required:
 * a backfill is an explicit act, and it writes queue rows whether or not the automatic path is on).
 */
import { hasFlag, optionValue } from '../forward/cli-args';

async function main(): Promise<void> {
  const hours = Number(optionValue(process.argv, 'hours') ?? process.env.ELECTRON_BACKFILL_HOURS ?? 24);
  if (!Number.isFinite(hours) || hours <= 0) throw new Error('--hours must be a positive number');
  if (hours > 24) throw new Error('--hours cannot exceed 24: Electron rejects events older than 24 hours');
  const limit = Number(optionValue(process.argv, 'limit') ?? 100_000);
  if (!Number.isFinite(limit) || limit <= 0) throw new Error('--limit must be a positive number');

  const to = new Date();
  const from = new Date(to.getTime() - hours * 3600_000);

  // Set before anything from the application is imported: the config modules read the environment once,
  // when they load, and this run must not take the live service's ports.
  process.env.INGEST_PORT = process.env.INGEST_PORT ?? '0';
  process.env.FORWARD_PORT = process.env.FORWARD_PORT ?? '0';
  process.env.MAINTENANCE = '1';
  // The backfill must not start a device listener or a forwarding loop of its own; it reads and writes
  // the queue and exits.
  process.env.ELECTRON_ENABLED = '0';
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../app.module');
  const { PrismaElectronOutboxStore } = await import('./prisma-electron-outbox.store');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['warn', 'error'] });
  try {
    const store = app.get(PrismaElectronOutboxStore);
    const queued = await store.backfill(from, to, limit);
    const stats = await store.stats();
    const summary = {
      from: from.toISOString(),
      to: to.toISOString(),
      hours,
      limit,
      queued,
      truncated: queued >= limit,
      queue: stats,
      dryRun: process.env.ELECTRON_DRY_RUN !== '0',
    };
    process.stdout.write(hasFlag(process.argv, 'json') ? `${JSON.stringify(summary)}\n` : `${JSON.stringify(summary, null, 2)}\n`);
  } finally {
    await app.close();
  }
}

main().catch((err: Error) => {
  process.stderr.write(`electron-backfill failed: ${err.stack ?? err.message}\n`);
  process.exit(1);
});

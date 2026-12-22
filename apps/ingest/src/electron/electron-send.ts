/**
 * One pass of the Electron queue, then exit.
 *
 * The same work the worker does on its timer, run once - for a dry run you can read, for a cron that
 * prefers an explicit tick to a daemon, and for the first review of the payloads before a key exists.
 *
 *   ELECTRON_ENABLED=1 ELECTRON_DRY_RUN=1 DATABASE_URL=... node apps/ingest/dist/electron/electron-send.js
 *   node apps/ingest/dist/electron/electron-send.js --json
 *
 * Dry run is not a flag here: it is `ELECTRON_DRY_RUN`, the same switch the worker reads, so a run
 * cannot accidentally be live by passing the wrong option. With the variable unset the pass prints the
 * events it would send and transmits nothing.
 *
 * Environment: DATABASE_URL, ELECTRON_ENABLED (starts no timer here; the pass runs either way),
 * ELECTRON_DRY_RUN, ELECTRON_API_KEY (needed only for a live pass), ELECTRON_BATCH_MAX.
 */
import { hasFlag } from '../forward/cli-args';

async function main(): Promise<void> {
  process.env.INGEST_PORT = process.env.INGEST_PORT ?? '0';
  process.env.FORWARD_PORT = process.env.FORWARD_PORT ?? '0';
  process.env.MAINTENANCE = '1';
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../app.module');
  const { ElectronForwarderService } = await import('./electron-forwarder.service');
  const { PrismaElectronOutboxStore } = await import('./prisma-electron-outbox.store');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['log', 'warn', 'error'] });
  try {
    const service = app.get(ElectronForwarderService);
    const result = await service.forwarder.runOnce();
    const stats = await app.get(PrismaElectronOutboxStore).stats();
    const summary = { ...result, queue: stats };
    // The events themselves are logged by the forwarder, one line each; this is the count that says
    // whether the pass did anything, and the queue's state afterwards.
    process.stdout.write(hasFlag(process.argv, 'json') ? `${JSON.stringify(summary)}\n` : `${JSON.stringify(summary, null, 2)}\n`);
    // A pass that failed rows is not a clean run: the exit code says so, without calling it an error.
    process.exitCode = result.failed > 0 ? 2 : 0;
  } finally {
    await app.close();
  }
}

main().catch((err: Error) => {
  process.stderr.write(`electron-send failed: ${err.stack ?? err.message}\n`);
  process.exit(1);
});

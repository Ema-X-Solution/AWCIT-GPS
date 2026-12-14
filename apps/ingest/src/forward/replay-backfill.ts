/**
 * A one-off replay over a window you name, for recovering an outage.
 *
 * The scheduled replay continues from its durable cursor. That is right for the steady state and
 * wrong for an outage: if the cursor moved past a window, or if a device had no Traccar id while the
 * window was being skipped, the scheduled run may never look there again. This command ignores the
 * cursor entirely, reads exactly the window it is given, and does not move the cursor, so the
 * scheduled job's own position is unchanged.
 *
 * It also links first by default: a device with no Traccar id cannot be read at all, so linking is
 * what turns "invisible" into "recoverable".
 *
 *   node apps/ingest/dist/forward/replay-backfill.js --from 2026-12-15T00:00:00Z --to 2026-12-15T01:00:00Z
 *
 * Environment: DATABASE_URL, TRACCAR_URL, TRACCAR_TOKEN, TRACCAR_DB_URL (for the device mapping).
 */
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { DeviceLinker } from './device-linker.service';
import { ReplayService } from './replay.service';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main(): Promise<void> {
  const fromRaw = arg('from');
  const toRaw = arg('to') ?? new Date().toISOString();
  if (!fromRaw) throw new Error('--from is required (ISO instant)');
  const from = new Date(fromRaw);
  const to = new Date(toRaw);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new Error('--from/--to must be ISO instants');
  if (from >= to) throw new Error('--from must be before --to');

  // A maintenance run must not bind the ports the live service uses.
  process.env.INGEST_PORT = process.env.INGEST_PORT ?? '0';
  process.env.FORWARD_PORT = process.env.FORWARD_PORT ?? '0';

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['log', 'warn', 'error'] });
  try {
    const link = arg('no-link') === undefined ? await app.get(DeviceLinker).run() : null;
    const replay = await app.get(ReplayService).run({ from, to, advanceCursor: false });
    process.stdout.write(`${JSON.stringify({ link, replay }, null, 2)}\n`);
  } finally {
    await app.close();
  }
}

main().catch((err: Error) => {
  process.stderr.write(`replay-backfill failed: ${err.stack ?? err.message}\n`);
  process.exit(1);
});

/**
 * A one-off replay over a window you name, for recovering an outage.
 *
 * The scheduled replay continues from each device's own stored progress. That is right for the steady
 * state and wrong for an outage: if a device had no Traccar id while a window was being skipped, or
 * the process was down for longer than the lookback, the scheduled run may never look there again.
 * This command ignores stored progress entirely, reads exactly the window it is given, and does not
 * move anyone's progress, so the scheduled job is left where it was.
 *
 * It links first: a device with no Traccar id cannot be read at all, so linking is what turns
 * "invisible" into "recoverable".
 *
 *   node apps/ingest/dist/forward/replay-backfill.js --from 2026-12-15T00:00:00Z --to 2026-12-15T01:00:00Z
 *
 *   node apps/ingest/dist/forward/replay-backfill.js --repair --from ... --to ...
 *
 * --repair re-reads the whole range for every device and inserts whatever is missing, ignoring saved
 * progress and leaving the periodic cursor alone. Use it when you suspect a window was marked done
 * while rows behind it are absent; the default backfill mode resumes instead.
 *
 * Environment: DATABASE_URL, TRACCAR_URL, TRACCAR_TOKEN, TRACCAR_DB_URL (for the device mapping).
 */
// Static: this module has no side effects, and the window bounds are parsed before anything else runs.
import { parseWindowBound } from './window-bound';

import { hasFlag, optionValue } from './cli-args';

const flag = (name: string): boolean => hasFlag(process.argv, name);
const arg = (name: string): string | undefined => optionValue(process.argv, name);

async function main(): Promise<void> {
  const fromRaw = arg('from');
  const toRaw = arg('to') ?? new Date().toISOString();
  if (!fromRaw) throw new Error('--from is required (ISO instant with Z or an offset)');
  const from = parseWindowBound(fromRaw, '--from');
  const to = parseWindowBound(toRaw, '--to');
  if (from >= to) throw new Error('--from must be before --to');

  // Set before anything from the application is imported: the config modules read the environment
  // once, when they load, and this run must not take the live service's ports.
  process.env.INGEST_PORT = process.env.INGEST_PORT ?? '0';
  process.env.FORWARD_PORT = process.env.FORWARD_PORT ?? '0';
  // No device listener, no forward endpoint, no scheduled replay or linker tick: a maintenance run
  // works next to the live service without touching what it owns.
  process.env.MAINTENANCE = '1';
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../app.module');
  const { DeviceLinker } = await import('./device-linker.service');
  const { ReplayService, backfillExitCode } = await import('./replay.service');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['log', 'warn', 'error'] });
  try {
    // Both loops live in ./backfill so the command's own orchestration is what the tests drive.
    const { linkAll, replayAll, repairAll } = await import('./backfill');
    const link = flag('no-link') ? null : await linkAll(app.get(DeviceLinker));
    // Three operations, kept apart on purpose: --repair re-verifies a range and ignores saved
    // progress; the default is a backfill that resumes. Neither touches the periodic cursor.
    const replay = flag('repair')
      ? await repairAll(app.get(ReplayService), from, to)
      : await replayAll(app.get(ReplayService), from, to);
    // One line with --json, so a script that has to read this run's own summary can parse it instead
    // of scraping logs. The pretty form stays the default for a person reading a terminal.
    process.stdout.write(
      flag('json') ? `${JSON.stringify({ link, replay })}\n` : `${JSON.stringify({ link, replay }, null, 2)}\n`,
    );
    // A command that leaves work behind says so with its exit code, so a script cannot read a partial
    // recovery as a finished one.
    process.exitCode = backfillExitCode(replay);
  } finally {
    await app.close();
  }
}

main().catch((err: Error) => {
  process.stderr.write(`replay-backfill failed: ${err.stack ?? err.message}\n`);
  process.exit(1);
});

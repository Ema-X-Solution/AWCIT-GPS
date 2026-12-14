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
 * Environment: DATABASE_URL, TRACCAR_URL, TRACCAR_TOKEN, TRACCAR_DB_URL (for the device mapping).
 */
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

/** Devices linked per pass; the linker batches its own work, so this repeats until it is done. */
const MAX_LINK_PASSES = 200;

/** The linker's per-run summary, added up over the passes this command makes. */
interface LinkTotals {
  passes: number;
  unlinked: number;
  linked: number;
  foundInDirectory: number;
  created: number;
  mappingUnresolved: number;
  failed: number;
}

async function main(): Promise<void> {
  const fromRaw = arg('from');
  const toRaw = arg('to') ?? new Date().toISOString();
  if (!fromRaw) throw new Error('--from is required (ISO instant)');
  const from = new Date(fromRaw);
  const to = new Date(toRaw);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new Error('--from/--to must be ISO instants');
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
  const { ReplayService } = await import('./replay.service');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['log', 'warn', 'error'] });
  try {
    let link = null;
    if (arg('no-link') === undefined) {
      const linker = app.get(DeviceLinker);
      const passes: Array<{ unlinked: number; linked: number; foundInDirectory: number; created: number; mappingUnresolved: number; failed: number }> = [];
      for (let i = 0; i < MAX_LINK_PASSES; i++) {
        const summary = await linker.run();
        passes.push(summary);
        // Nothing left unlinked, or nothing learned this pass: either way another pass is pointless.
        if (summary.unlinked === 0 || summary.linked === 0) break;
      }
      link = passes.reduce<LinkTotals>(
        (acc, s) => ({
          passes: acc.passes + 1,
          unlinked: Math.max(acc.unlinked, s.unlinked),
          linked: acc.linked + s.linked,
          foundInDirectory: acc.foundInDirectory + s.foundInDirectory,
          created: acc.created + s.created,
          mappingUnresolved: acc.mappingUnresolved + s.mappingUnresolved,
          failed: acc.failed + s.failed,
        }),
        { passes: 0, unlinked: 0, linked: 0, foundInDirectory: 0, created: 0, mappingUnresolved: 0, failed: 0 },
      );
    }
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

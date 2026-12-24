/**
 * The guide's own go-live check: `GET /v1/telemetry/ping`.
 *
 * It answers with the provider id and the server's time, which is the only way to prove the key and
 * the network without sending a single thing about a vehicle. Nothing is written and nothing is
 * queued: this command is a read.
 *
 *   node apps/ingest/dist/electron/electron-ping.js
 *   node apps/ingest/dist/electron/electron-ping.js --json
 *
 * Environment: ELECTRON_API_KEY (required), ELECTRON_BASE_URL (defaults to the guide's production
 * address), ELECTRON_TIMEOUT_MS. Exit code 0 when the partner answered, 2 when it did not - so a
 * script can tell "the key is wrong" from "the process crashed".
 */
import { hasFlag } from '../forward/cli-args';
import { ElectronClient } from './electron-client';
import { electronConfig, electronSettings } from './electron.config';

async function main(): Promise<void> {
  const settings = electronSettings();
  const client = new ElectronClient(settings);
  const result = await client.ping();
  const summary = {
    ok: result.ok,
    httpStatus: result.httpStatus,
    baseUrl: settings.baseUrl,
    dryRun: electronConfig.dryRun,
    providerId: result.providerId ?? null,
    serverTime: result.serverTime ?? null,
    error: result.error ?? null,
  };
  process.stdout.write(hasFlag(process.argv, 'json') ? `${JSON.stringify(summary)}\n` : `${JSON.stringify(summary, null, 2)}\n`);
  process.exitCode = result.ok ? 0 : 2;
}

main().catch((err: Error) => {
  process.stderr.write(`electron-ping failed: ${err.stack ?? err.message}\n`);
  process.exit(1);
});

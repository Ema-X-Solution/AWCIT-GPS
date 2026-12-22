/**
 * How the Electron AVL forwarding is configured, and what it does when nobody configures it.
 *
 * Two switches, and their defaults are the whole safety story:
 *
 * - `ELECTRON_ENABLED` is off unless it is exactly `1`. Off means no queue row is written and no
 *   worker runs: the integration is present in the code and absent from the running system.
 * - `ELECTRON_DRY_RUN` is ON unless it is exactly `0`. On means the worker builds and logs the exact
 *   events it would send and transmits nothing. A deployment that turns the first switch on and
 *   forgets the second still sends nothing, which is the direction a default should fail in.
 *
 * The API key is read at call time and never logged, never written to a queue row and never included
 * in an error message: the guide's own error bodies are quoted back, the header is not.
 */
const int = (name: string, fallback: number): number => {
  const value = process.env[name];
  const parsed = value === undefined || value === '' ? NaN : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/** The guide's production base URL, minus the trailing slash the paths are joined onto. */
export const ELECTRON_DEFAULT_BASE_URL = 'https://electronapi.spb.com.sa/avl';

export const electronConfig = {
  /** Whether positions are queued and the worker runs at all. */
  get enabled(): boolean {
    return process.env.ELECTRON_ENABLED === '1';
  },
  /**
   * Whether the worker transmits. True by default: a run that has not been told otherwise does not
   * put a single event on the partner's server.
   */
  get dryRun(): boolean {
    return process.env.ELECTRON_DRY_RUN !== '0';
  },
  get baseUrl(): string {
    return (process.env.ELECTRON_BASE_URL ?? ELECTRON_DEFAULT_BASE_URL).replace(/\/+$/, '');
  },
  /** Issued by the Electron team. Empty means "not configured", which is a refusal, not a guess. */
  get apiKey(): string {
    return process.env.ELECTRON_API_KEY ?? '';
  },
  /** The batch endpoint's own ceiling (the guide: up to 1,000 events). */
  get batchMax(): number {
    return Math.min(Math.max(int('ELECTRON_BATCH_MAX', 1000), 1), 1000);
  },
  get timeoutMs(): number {
    return int('ELECTRON_TIMEOUT_MS', 15_000);
  },
  /** How often the worker looks for work. */
  get intervalMs(): number {
    return int('ELECTRON_INTERVAL_MS', 5_000);
  },
  /**
   * How long a claim holds its rows. Long enough for one batch on a slow link, short enough that a
   * worker that dies does not park the queue for a minute.
   */
  get lockSeconds(): number {
    return int('ELECTRON_LOCK_SECONDS', 120);
  },
  /** How many of the guide's 24 hours a backfill may reach back over. */
  get backfillHours(): number {
    return Math.min(Math.max(int('ELECTRON_BACKFILL_HOURS', 24), 1), 24);
  },
};

/** What the worker needs to know, so a test can hand it a config instead of the environment. */
export interface ElectronSettings {
  baseUrl: string;
  apiKey: string;
  batchMax: number;
  timeoutMs: number;
  lockSeconds: number;
  dryRun: boolean;
}

export function electronSettings(): ElectronSettings {
  return {
    baseUrl: electronConfig.baseUrl,
    apiKey: electronConfig.apiKey,
    batchMax: electronConfig.batchMax,
    timeoutMs: electronConfig.timeoutMs,
    lockSeconds: electronConfig.lockSeconds,
    dryRun: electronConfig.dryRun,
  };
}

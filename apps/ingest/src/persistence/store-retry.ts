/**
 * What to do when the write path cannot start its transaction.
 *
 * Observed on the lab round of 2026-12-18 at 200 devices: 719 of 2,400 frames were accepted by
 * Traccar and never stored, and the ingest logged exactly 719 failures, all of them
 * `Transaction API error: Unable to start a transaction in the given time` (Prisma P2028 - the
 * interactive transaction could not acquire a connection within `maxWait`). The listener answered
 * 503 and the record was never sent again, so a queue of a couple of seconds cost a third of a round.
 *
 * The distinction this module draws is between "not now" and "no": a saturated pool is a temporary
 * condition that a short, bounded wait inside the same request can outlast, while a constraint
 * violation or a refused identity is a fact about the record and retrying it only delays the answer.
 * The bound matters as much as the retry - a request that waits indefinitely turns a fast refusal
 * into a stalled forwarder, and Traccar's own timeout would then drop the record anyway.
 */

/** Prisma's codes for "the database was not reachable or not available in time". */
export const TRANSIENT_PRISMA_CODES = ['P2028', 'P2024', 'P1001', 'P1002', 'P1017'];

/** Prisma reports the pool wait as a message, not always with a code, so the text is checked too. */
const TRANSIENT_MESSAGES = [
  'Unable to start a transaction in the given time',
  'Timed out fetching a new connection from the connection pool',
  'Transaction already closed',
  'Connection pool timeout',
];

export function isTransientStoreError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string' && TRANSIENT_PRISMA_CODES.includes(code)) return true;
  const message = (err as { message?: unknown }).message;
  if (typeof message !== 'string') return false;
  return TRANSIENT_MESSAGES.some((fragment) => message.includes(fragment));
}

export interface RetryOptions {
  /** Total attempts, including the first. */
  attempts?: number;
  /** Wall-clock bound for the whole loop, including the sleeps. */
  budgetMs?: number;
  /** Delay before the second attempt; it doubles for each attempt after that. */
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs `fn`, retrying only the failures that say "not now", within a bounded time.
 *
 * The last error is what surfaces: a caller that has already waited out its budget needs the real
 * reason, not a wrapper that hides which attempt failed and why.
 */
export async function withStoreRetry<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const attempts = options.attempts ?? 3;
  const budgetMs = options.budgetMs ?? 5_000;
  const baseDelayMs = options.baseDelayMs ?? 150;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const started = now();
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!isTransientStoreError(err)) throw err;
      const spent = now() - started;
      if (attempt === attempts || spent >= budgetMs) break;
      await sleep(baseDelayMs * 2 ** (attempt - 1));
    }
  }
  throw lastError;
}

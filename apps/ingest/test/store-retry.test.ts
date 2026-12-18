import { isTransientStoreError, withStoreRetry } from '../src/persistence/store-retry';

/**
 * What happens when the write path cannot start its transaction.
 *
 * Observed on the lab round of 2026-12-18 at 200 devices: 719 of 2,400 frames were accepted by
 * Traccar and never stored, and the ingest logged exactly 719 failures, all of them
 * `Transaction API error: Unable to start a transaction in the given time`. The record was refused
 * with a 503 and never sent again, so a queue of a couple of seconds cost a third of the round.
 *
 * The rule these cases hold: a failure that says "not now" is retried inside the request, within a
 * bound, and anything else is a real failure and is raised at once - a record that cannot be stored
 * for a reason must not be retried into a longer stall.
 */
describe('telling "not now" from a real failure', () => {
  it('reads a transaction that could not start as transient', () => {
    const err = new Error('Transaction API error: Unable to start a transaction in the given time.');
    expect(isTransientStoreError(err)).toBe(true);
  });

  it('reads Prisma codes P2028, P2024, P1001, P1002 and P1017 as transient', () => {
    for (const code of ['P2028', 'P2024', 'P1001', 'P1002', 'P1017']) {
      expect(isTransientStoreError(Object.assign(new Error('pool'), { code }))).toBe(true);
    }
  });

  it('does not read a constraint or a programming error as transient', () => {
    expect(isTransientStoreError(Object.assign(new Error('unique'), { code: 'P2002' }))).toBe(false);
    expect(isTransientStoreError(new Error('refusing to store an unverified identity'))).toBe(false);
    expect(isTransientStoreError(null)).toBe(false);
    expect(isTransientStoreError('Transaction API error')).toBe(false);
  });
});

describe('retrying inside the request', () => {
  const noSleep = async () => {};

  it('returns the first success without waiting again', async () => {
    let calls = 0;
    const value = await withStoreRetry(async () => { calls += 1; return 'stored'; }, { sleep: noSleep });
    expect(value).toBe('stored');
    expect(calls).toBe(1);
  });

  it('recovers when the transaction starts on a later attempt', async () => {
    let calls = 0;
    const value = await withStoreRetry(async () => {
      calls += 1;
      if (calls < 3) throw new Error('Transaction API error: Unable to start a transaction in the given time.');
      return 'stored';
    }, { sleep: noSleep });
    expect(value).toBe('stored');
    expect(calls).toBe(3);
  });

  it('gives up at the attempt limit and raises the last error', async () => {
    let calls = 0;
    await expect(withStoreRetry(async () => {
      calls += 1;
      throw new Error('Transaction API error: Unable to start a transaction in the given time.');
    }, { sleep: noSleep, attempts: 3 })).rejects.toThrow(/Unable to start a transaction/);
    expect(calls).toBe(3);
  });

  it('raises a real failure on the first attempt, without retrying it', async () => {
    let calls = 0;
    await expect(withStoreRetry(async () => {
      calls += 1;
      throw Object.assign(new Error('unique violation'), { code: 'P2002' });
    }, { sleep: noSleep })).rejects.toThrow(/unique violation/);
    expect(calls).toBe(1);
  });

  it('stops retrying once the time budget is spent, even when the errors are transient', async () => {
    let calls = 0;
    const started = Date.now();
    await expect(withStoreRetry(async () => {
      calls += 1;
      // A clock that advances a second per call, so the budget is what ends the loop.
      throw new Error('Transaction API error: Unable to start a transaction in the given time.');
    }, { sleep: noSleep, attempts: 10, budgetMs: 0, now: () => started + calls * 1000 })).rejects.toThrow();
    expect(calls).toBe(1);
  });
});

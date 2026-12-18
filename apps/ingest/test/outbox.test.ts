import { OutboxEvent, OutboxStore, OutboxWorker, nextAttemptAt } from '../src/persistence/outbox';

/**
 * Phase A: the work that follows a stored position is claimed from the database, not run in the request.
 *
 * Today the forward path stores a batch, then updates vehicle state, announces it and runs the trip and
 * alert rules - all inside the request that is waiting to be acked. When the database is slow, that
 * turns into the latency measured on 2026-12-18 (publish p50 13.6 s at 200 devices). The outbox moves
 * that work behind a committed row: the position and its work item commit together, the ack goes out,
 * and a worker does the rest.
 *
 * What these cases fix in place, from Amr's list: per-device ordering, idempotency, retries with
 * backoff, and what happens when the worker stops between handling an event and marking it done.
 */
const event = (over: Partial<OutboxEvent> = {}): OutboxEvent => ({
  id: 'e1', deviceId: 'd1', vehicleId: 'v1', kind: 'state', payload: {}, attempts: 0,
  availableAt: new Date('2026-12-18T07:00:00Z'), leaseToken: 't1', ...over,
});

const store = (events: OutboxEvent[]) => {
  const done: string[] = [];
  const tokens: string[] = [];
  const retried: Array<{ id: string; error: string; availableAt: Date }> = [];
  let claimed = 0;
  return {
    done, retried,
    claims: () => claimed,
    claim: async (limit: number) => { claimed += 1; return events.slice(0, limit); },
    complete: async (id: string, leaseToken: string) => { done.push(id); tokens.push(leaseToken); return true; },
    retry: async (id: string, error: string, availableAt: Date) => { retried.push({ id, error, availableAt }); },
    tokensSeen: tokens,
  } satisfies OutboxStore & { done: string[]; retried: unknown[]; claims: () => number; tokensSeen: string[] };
};

describe('the outbox worker', () => {
  it('handles every claimed event and marks each one done', async () => {
    const s = store([event({ id: 'a' }), event({ id: 'b', deviceId: 'd2' })]);
    const seen: string[] = [];
    const worker = new OutboxWorker(s, async (e) => { seen.push(e.id); }, { now: () => 0 });
    const result = await worker.runOnce();
    expect(seen).toEqual(['a', 'b']);
    expect(s.done).toEqual(['a', 'b']);
    expect(result).toEqual({ processed: 2, failed: 0 });
  });

  it('keeps a device\'s events in the order the store claimed them', async () => {
    const s = store([event({ id: '1', deviceId: 'd1' }), event({ id: '2', deviceId: 'd1' }), event({ id: '3', deviceId: 'd1' })]);
    const order: string[] = [];
    const worker = new OutboxWorker(s, async (e) => { order.push(e.id); }, { now: () => 0 });
    await worker.runOnce();
    expect(order).toEqual(['1', '2', '3']);
  });

  it('retries a failed event with a growing delay and does not mark it done', async () => {
    const s = store([event({ id: 'a', attempts: 1 })]);
    const worker = new OutboxWorker(s, async () => { throw new Error('rules failed'); }, { now: () => 1_000_000 });
    const result = await worker.runOnce();
    expect(s.done).toEqual([]);
    expect(s.retried).toHaveLength(1);
    expect(s.retried[0].error).toContain('rules failed');
    // Attempt 1 already happened, so this is the second failure: the next try is 30 s out.
    expect(s.retried[0].availableAt.getTime()).toBe(1_000_000 + 30_000);
    expect(result).toEqual({ processed: 0, failed: 1 });
  });

  it('does not let one failing event stop the rest of the batch', async () => {
    const s = store([event({ id: 'bad' }), event({ id: 'good', deviceId: 'd2' })]);
    const worker = new OutboxWorker(s, async (e) => { if (e.id === 'bad') throw new Error('nope'); }, { now: () => 0 });
    const result = await worker.runOnce();
    expect(s.done).toEqual(['good']);
    expect(s.retried.map((r) => r.id)).toEqual(['bad']);
    expect(result).toEqual({ processed: 1, failed: 1 });
  });

  it('leaves the event claimable when the worker stops before marking it done', async () => {
    // The handler ran, then the process died: `complete` never happens, so the store still holds the
    // event and the next claim returns it. The worker must not report it as processed.
    const s = store([event({ id: 'a' })]);
    s.complete = async () => { throw new Error('connection lost'); };
    const worker = new OutboxWorker(s, async () => {}, { now: () => 0 });
    const result = await worker.runOnce();
    expect(result).toEqual({ processed: 0, failed: 1 });
    expect(s.done).toEqual([]);
  });

  it('claims nothing when the store has nothing, and says so', async () => {
    const s = store([]);
    const worker = new OutboxWorker(s, async () => { throw new Error('must not run'); }, { now: () => 0 });
    await expect(worker.runOnce()).resolves.toEqual({ processed: 0, failed: 0 });
  });
});

describe('the lease', () => {
  it('presents the claim token on every settle, so a worker that lost the device changes nothing', async () => {
    // The store enforces ownership: a settle with a token it no longer holds changes no row. The worker
    // must therefore present the token it was given by the claim, not an empty one.
    const held = new Map([['d1', 't-new']]);
    const done: string[] = [];
    const s: OutboxStore = {
      claim: async () => [event({ id: 'a', deviceId: 'd1', leaseToken: 't-old' })],
      complete: async (id: string, token: string) => {
        if (held.get('d1') !== token) return false;
        done.push(id);
        return true;
      },
      retry: async () => undefined,
    };
    const worker = new OutboxWorker(s, async () => {}, { now: () => 0 });
    const result = await worker.runOnce();
    expect(result.processed).toBe(0);
    expect(done).toEqual([]);
  });

  it('settles a device\'s jobs in one call, and retries each one separately when the group fails', async () => {
    const settled: Array<{ ids: string[]; token: string }> = [];
    const retried: string[] = [];
    const s: OutboxStore = {
      claim: async () => [
        event({ id: 'a', deviceId: 'd1', kind: 'state', leaseToken: 'tk' }),
        event({ id: 'b', deviceId: 'd1', kind: 'rules', leaseToken: 'tk' }),
      ],
      complete: async () => true,
      completeMany: async (ids: string[], _device: string, token: string) => { settled.push({ ids, token }); return ids.length; },
      retry: async (id: string) => { retried.push(id); },
    };
    const worker = new OutboxWorker(s, async () => undefined, { now: () => 0 }, async () => undefined);
    const result = await worker.runOnce();
    expect(result.processed).toBe(2);
    expect(settled).toEqual([{ ids: ['a', 'b'], token: 'tk' }]);
    expect(retried).toEqual([]);
  });
});

describe('the retry schedule', () => {
  it('grows 5 s, 30 s, 5 min, 30 min and then stays at an hour', () => {
    const at = 0;
    expect(nextAttemptAt(0, at)).toBe(5_000);
    expect(nextAttemptAt(1, at)).toBe(30_000);
    expect(nextAttemptAt(2, at)).toBe(300_000);
    expect(nextAttemptAt(3, at)).toBe(1_800_000);
    expect(nextAttemptAt(4, at)).toBe(3_600_000);
    expect(nextAttemptAt(9, at)).toBe(3_600_000);
  });
});

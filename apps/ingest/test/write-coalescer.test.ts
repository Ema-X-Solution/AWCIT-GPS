import { WriteCoalescer } from '../src/persistence/write-coalescer';

/**
 * Phase B: one transaction for the records several requests brought, instead of one per request.
 *
 * Measured on the 2026-12-18 lab round: Traccar sent 2,400 requests carrying 2,400 records, one
 * record per request, and the write path opened a transaction, a touch and three publish steps for
 * each one. A "bulk insert" over single-record batches is still a single-record insert, so the only
 * way the statement count falls is to write several requests' records together.
 *
 * What these cases hold is the contract the forward listener depends on: a caller still gets its own
 * outcome for its own records, ordering within a device is preserved, a batch goes out when it is
 * full or when the window closes, and a failure rejects every caller in that batch instead of
 * pretending to have stored their records.
 */
type Item = { device: string; seq: number };
type Outcome = { stored: number };

const flushRecorder = () => {
  const batches: Item[][] = [];
  const flush = async (items: Item[]): Promise<Outcome[]> => {
    batches.push(items.map((i) => ({ ...i })));
    return items.map(() => ({ stored: 1 }));
  };
  return { batches, flush };
};

/** A clock the test advances by hand, so no case depends on real time passing. */
const fakeClock = () => {
  let now = 0;
  const timers: Array<{ at: number; run: () => void }> = [];
  return {
    now: () => now,
    setTimeout: (run: () => void, ms: number) => {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return timer as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => {
      const index = timers.indexOf(timer as unknown as { at: number; run: () => void });
      if (index >= 0) timers.splice(index, 1);
    },
    async advance(ms: number) {
      now += ms;
      for (const timer of [...timers]) {
        if (timer.at <= now) {
          timers.splice(timers.indexOf(timer), 1);
          timer.run();
        }
      }
      // Let the flush's own promise chain settle before the test looks at it.
      await Promise.resolve();
      await Promise.resolve();
    },
  };
};

describe('coalescing writes', () => {
  it('sends one batch for several requests that arrive inside the window', async () => {
    const { batches, flush } = flushRecorder();
    const clock = fakeClock();
    const coalescer = new WriteCoalescer<Item, Outcome>(flush, { windowMs: 100, maxBatch: 10, ...clock });

    const a = coalescer.enqueue({ device: 'A', seq: 1 });
    const b = coalescer.enqueue({ device: 'B', seq: 1 });
    await clock.advance(100);
    await expect(Promise.all([a, b])).resolves.toEqual([{ stored: 1 }, { stored: 1 }]);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toEqual([{ device: 'A', seq: 1 }, { device: 'B', seq: 1 }]);
  });

  it('gives each caller its own outcome, in its own position', async () => {
    const clock = fakeClock();
    const flush = async (items: Item[]): Promise<Outcome[]> => items.map((i) => ({ stored: i.seq }));
    const coalescer = new WriteCoalescer<Item, Outcome>(flush, { windowMs: 50, maxBatch: 10, ...clock });

    const first = coalescer.enqueue({ device: 'A', seq: 7 });
    const second = coalescer.enqueue({ device: 'A', seq: 9 });
    await clock.advance(50);
    await expect(Promise.all([first, second])).resolves.toEqual([{ stored: 7 }, { stored: 9 }]);
  });

  it('flushes at once when the batch is full, without waiting for the window', async () => {
    const { batches, flush } = flushRecorder();
    const clock = fakeClock();
    const coalescer = new WriteCoalescer<Item, Outcome>(flush, { windowMs: 100, maxBatch: 2, ...clock });

    const a = coalescer.enqueue({ device: 'A', seq: 1 });
    const b = coalescer.enqueue({ device: 'A', seq: 2 });
    // No advance: the second enqueue is what sends it.
    await expect(Promise.all([a, b])).resolves.toEqual([{ stored: 1 }, { stored: 1 }]);
    expect(batches).toHaveLength(1);
  });

  it('keeps a device\'s records in the order they were handed over', async () => {
    const { batches, flush } = flushRecorder();
    const clock = fakeClock();
    const coalescer = new WriteCoalescer<Item, Outcome>(flush, { windowMs: 100, maxBatch: 10, ...clock });

    const pending = [1, 2, 3, 4].map((seq) => coalescer.enqueue({ device: 'A', seq }));
    await clock.advance(100);
    await Promise.all(pending);
    expect(batches[0].map((i) => i.seq)).toEqual([1, 2, 3, 4]);
  });

  it('rejects every caller in a batch that failed, rather than claiming a store', async () => {
    const clock = fakeClock();
    const flush = async (): Promise<Outcome[]> => {
      throw new Error('Transaction API error: Unable to start a transaction in the given time.');
    };
    const coalescer = new WriteCoalescer<Item, Outcome>(flush, { windowMs: 100, maxBatch: 10, ...clock });

    const a = coalescer.enqueue({ device: 'A', seq: 1 });
    const b = coalescer.enqueue({ device: 'B', seq: 1 });
    await clock.advance(100);
    await expect(a).rejects.toThrow(/Unable to start a transaction/);
    await expect(b).rejects.toThrow(/Unable to start a transaction/);
  });

  it('starts a fresh batch after a flush, with nothing carried over', async () => {
    const { batches, flush } = flushRecorder();
    const clock = fakeClock();
    const coalescer = new WriteCoalescer<Item, Outcome>(flush, { windowMs: 100, maxBatch: 10, ...clock });

    const first = coalescer.enqueue({ device: 'A', seq: 1 });
    await clock.advance(100);
    await first;
    const second = coalescer.enqueue({ device: 'B', seq: 2 });
    await clock.advance(100);
    await second;
    expect(batches).toHaveLength(2);
    expect(batches[1]).toEqual([{ device: 'B', seq: 2 }]);
  });

  it('reports the size of the batch it is holding, so the listener can expose the lag', async () => {
    const { flush } = flushRecorder();
    const clock = fakeClock();
    const coalescer = new WriteCoalescer<Item, Outcome>(flush, { windowMs: 100, maxBatch: 10, ...clock });

    expect(coalescer.pending()).toBe(0);
    const a = coalescer.enqueue({ device: 'A', seq: 1 });
    const b = coalescer.enqueue({ device: 'A', seq: 2 });
    expect(coalescer.pending()).toBe(2);
    await clock.advance(100);
    await Promise.all([a, b]);
    expect(coalescer.pending()).toBe(0);
  });
});

/**
 * Amr's conditions 3, 5 and 8: a bounded queue, a bounded number of concurrent flushes, and the
 * three waits measured apart so a diagnosis can say which one moved.
 */
describe('bounds and measurement', () => {
  const flushRecorder = () => {
    const batches: Item[][] = [];
    let release: (() => void) | null = null;
    const flush = async (items: Item[]): Promise<Outcome[]> => {
      batches.push(items.map((i) => ({ ...i })));
      if (release) await new Promise<void>((resolve) => { release = resolve; });
      return items.map(() => ({ stored: 1 }));
    };
    return { batches, flush, hold: () => { release = () => {}; }, releaseAll: () => { release?.(); release = null; } };
  };

  it('refuses a record when the queue is full instead of growing without a limit', async () => {
    const clock = fakeClock();
    const coalescer = new WriteCoalescer<Item, Outcome>(async (items) => items.map(() => ({ stored: 1 })), {
      windowMs: 100, maxBatch: 10, maxQueue: 2, ...clock,
    });
    const a = coalescer.enqueue({ device: 'A', seq: 1 });
    const b = coalescer.enqueue({ device: 'A', seq: 2 });
    await expect(coalescer.enqueue({ device: 'A', seq: 3 })).rejects.toThrow(/queue is full/i);
    await clock.advance(100);
    await Promise.all([a, b]);
  });

  it('runs one flush at a time, so the connection count cannot be multiplied by the window', async () => {
    const clock = fakeClock();
    const batches: Item[][] = [];
    let open = 0;
    let peak = 0;
    const coalescer = new WriteCoalescer<Item, Outcome>(async (items) => {
      open += 1;
      peak = Math.max(peak, open);
      batches.push(items);
      await Promise.resolve();
      await Promise.resolve();
      open -= 1;
      return items.map(() => ({ stored: 1 }));
    }, { windowMs: 100, maxBatch: 2, maxConcurrent: 1, ...clock });

    const first = [coalescer.enqueue({ device: 'A', seq: 1 }), coalescer.enqueue({ device: 'A', seq: 2 })];
    const second = [coalescer.enqueue({ device: 'B', seq: 1 }), coalescer.enqueue({ device: 'B', seq: 2 })];
    await clock.advance(100);
    await Promise.all([...first, ...second]);
    expect(peak).toBe(1);
    expect(batches).toHaveLength(2);
  });

  it('measures queue wait and flush duration separately from anything the database reports', async () => {
    const clock = fakeClock();
    const coalescer = new WriteCoalescer<Item, Outcome>(async (items) => {
      await clock.advance(20);
      return items.map(() => ({ stored: 1 }));
    }, { windowMs: 100, maxBatch: 10, ...clock });

    const a = coalescer.enqueue({ device: 'A', seq: 1 });
    await clock.advance(100);
    await a;
    const stats = coalescer.stats();
    expect(stats.queueWaitMs).toBeGreaterThanOrEqual(100);
    expect(stats.flushMs).toBeGreaterThanOrEqual(20);
    expect(stats.flushes).toBe(1);
    expect(stats.records).toBe(1);
  });
});

/**
 * Amr's condition 6: one corrupt record must not keep failing the healthy ones.
 *
 * A batch is one transaction, so a single record the database refuses takes the whole batch down with
 * it. Retrying the same batch forever would refuse every healthy record that shares a window with the
 * bad one. The way out is to isolate: when a batch fails and the batch has company, write its records
 * one at a time so only the record that is actually bad is refused, and it is refused every time.
 */
describe('isolating a bad record', () => {
  it('refuses only the record the database rejects, and stores the rest', async () => {
    const clock = fakeClock();
    const flush = async (items: Item[]): Promise<Outcome[]> => {
      if (items.some((i) => i.seq === 13)) throw Object.assign(new Error('invalid record'), { code: 'P2002' });
      return items.map(() => ({ stored: 1 }));
    };
    const coalescer = new WriteCoalescer<Item, Outcome>(flush, {
      windowMs: 100, maxBatch: 10, isolateOnError: true, ...clock,
    });

    const good1 = coalescer.enqueue({ device: 'A', seq: 1 });
    const bad = coalescer.enqueue({ device: 'A', seq: 13 });
    const good2 = coalescer.enqueue({ device: 'B', seq: 2 });
    await clock.advance(100);

    await expect(good1).resolves.toEqual({ stored: 1 });
    await expect(good2).resolves.toEqual({ stored: 1 });
    await expect(bad).rejects.toThrow(/invalid record/);
  });

  it('does not isolate when the failure is the pool, which would just multiply the work', async () => {
    const clock = fakeClock();
    let calls = 0;
    const flush = async (items: Item[]): Promise<Outcome[]> => {
      calls += 1;
      throw new Error('Transaction API error: Unable to start a transaction in the given time.');
    };
    const coalescer = new WriteCoalescer<Item, Outcome>(flush, {
      windowMs: 100, maxBatch: 10, isolateOnError: true, ...clock,
    });

    const a = coalescer.enqueue({ device: 'A', seq: 1 });
    const b = coalescer.enqueue({ device: 'A', seq: 2 });
    await clock.advance(100);
    await expect(a).rejects.toThrow(/Unable to start a transaction/);
    await expect(b).rejects.toThrow(/Unable to start a transaction/);
    expect(calls).toBe(1);
  });

  it('refuses a record that fails on its own, every time it is offered', async () => {
    const clock = fakeClock();
    const flush = async (items: Item[]): Promise<Outcome[]> => {
      if (items.some((i) => i.seq === 13)) throw Object.assign(new Error('invalid record'), { code: 'P2002' });
      return items.map(() => ({ stored: 1 }));
    };
    const coalescer = new WriteCoalescer<Item, Outcome>(flush, {
      windowMs: 100, maxBatch: 10, isolateOnError: true, ...clock,
    });

    const bad = coalescer.enqueue({ device: 'A', seq: 13 });
    await clock.advance(100);
    await expect(bad).rejects.toThrow(/invalid record/);
    const again = coalescer.enqueue({ device: 'A', seq: 13 });
    await clock.advance(100);
    await expect(again).rejects.toThrow(/invalid record/);
  });
});

import { PositionWriter } from '../src/persistence/position-writer.service';
import { PrismaOutboxStore } from '../src/persistence/prisma-outbox.store';

/**
 * The work a stored batch creates is written inside the same transaction as the batch.
 *
 * This is the case that caught a real gap: PR #114 took the outbox store in the constructor and never
 * called it, so with the flag on the positions were stored and nothing followed them - no state, no
 * announce, no trips, no alerts. Nothing failed, because a missing call compiles.
 *
 * The assertion is on the transaction itself, not on the outcome: `outboxEvent.createMany` has to be
 * called on the same `tx` the positions were written on, in the same `$transaction` callback. An
 * enqueue issued after the commit would pass a "rows exist" check and still be wrong.
 */
const device = { id: '11111111-1111-1111-1111-111111111111', imei: '869000000000001', vehicleId: '22222222-2222-2222-2222-222222222222', protocol: 'gps103', route: 'gateway', enabled: true } as never;

const record = (iso: string) => ({
  timestamp: new Date(iso), latitude: 31.2, longitude: 29.9, speedKmh: 12, heading: 90,
  altitude: null, satellites: null, gpsValid: true, attributes: {}, fingerprint: `v2:${iso}`,
}) as never;

const harness = () => {
  const calls: string[] = [];
  const tx = {
    position: { createMany: async () => { calls.push('position.createMany'); return { count: 1 }; } },
    traccarReceipt: { createMany: async () => ({ count: 0 }) },
    // The position write also uses `$executeRaw` (the upsert-and-merge), so the fake has to tell the
    // two statements apart by what they are, not by which method was called - otherwise the assertion
    // counts the position statement as an outbox insert and proves nothing.
    $executeRaw: async (strings: TemplateStringsArray, ..._values: unknown[]) => {
      const sql = Array.isArray(strings) ? strings.join('?') : String(strings);
      calls.push(sql.includes('outbox_events') ? 'outbox.insert' : 'position.upsert');
      return 1;
    },
    $queryRaw: async () => [],
  };
  const prisma = {
    position: { findMany: async () => [] },
    $transaction: async (run: (t: unknown) => Promise<unknown>) => {
      calls.push('begin');
      const result = await run(tx);
      calls.push('commit');
      return result;
    },
  };
  const enqueued: Array<{ kind: string; dedupeKey: string; deviceId: string }> = [];
  const outbox = {
    enqueue: async (t: unknown, items: Array<{ kind: string; dedupeKey: string; deviceId: string }>) => {
      if (t !== tx) throw new Error('the outbox was handed a different transaction than the positions');
      enqueued.push(...items);
      // The real store writes through the caller's transaction; the fake has to do the same, or this
      // test would pass on an outbox that was handed the wrong client.
      await (t as { $executeRaw: (s: TemplateStringsArray, ...v: unknown[]) => Promise<number> })
        .$executeRaw`INSERT INTO outbox_events VALUES (...)`;
      return items.length;
    },
  } as unknown as PrismaOutboxStore;
  return { prisma, outbox, calls, enqueued, tx };
};

describe('the work a batch creates', () => {
  // The flag decides who writes the work: with it off the enqueue must stay silent, which is the case
  // "writes nothing at all when no outbox is configured" below. Everything else runs with it on.
  const original = process.env.OUTBOX_ENABLED;
  beforeEach(() => { process.env.OUTBOX_ENABLED = '1'; });
  afterEach(() => {
    if (original === undefined) delete process.env.OUTBOX_ENABLED;
    else process.env.OUTBOX_ENABLED = original;
  });

  it('is written on the same transaction as the positions', async () => {
    const h = harness();
    const writer = new PositionWriter(h.prisma as never, h.outbox);
    await writer.save(device, [record('2026-12-18T07:00:00Z')], 'live');
    expect(h.calls).toEqual(['begin', 'position.createMany', 'position.upsert', 'outbox.insert', 'commit']);
    expect(h.enqueued.map((e) => e.kind)).toEqual(['state', 'notify', 'rules']);
    expect(h.enqueued.every((e) => e.deviceId === '11111111-1111-1111-1111-111111111111')).toBe(true);
  });

  it('writes work for a replayed batch too, because replay is how a missed position reaches the map', async () => {
    // The exclusion that used to skip replay left replayed positions stored with no state, no map
    // update and no rules. The guards do the job instead: the state never moves backwards and the
    // announce is suppressed for a position that is no longer current.
    const h = harness();
    const writer = new PositionWriter(h.prisma as never, h.outbox);
    await writer.save(device, [record('2026-12-18T07:00:00Z')], 'replay');
    expect(h.calls).toEqual(['begin', 'position.createMany', 'position.upsert', 'outbox.insert', 'commit']);
    expect(h.enqueued.map((e) => e.kind)).toEqual(['state', 'notify', 'rules']);
  });

  it('keys every position of a batch by its own time, so several positions in one transaction stay distinct', async () => {
    // A batch can carry several positions of one device with different timestamps. A key built from the
    // batch, or from the first position, would collapse them into one job and lose the rest.
    //
    // The key belongs to the position and the three kinds of one position share it, because the outbox
    // dedupes on (device, kind, key): that is what makes a replay of the same position insert its three
    // rows once. Distinctness therefore has to be asserted per kind. An earlier version of this test
    // expected nine distinct keys and failed on correct code - three positions produce three keys,
    // each repeated once per kind.
    const h = harness();
    const writer = new PositionWriter(h.prisma as never, h.outbox);
    await writer.save(device, [
      record('2026-12-18T07:00:00Z'),
      record('2026-12-18T07:00:10Z'),
      record('2026-12-18T07:00:20Z'),
    ], 'live');
    expect(h.enqueued).toHaveLength(9);
    expect(new Set(h.enqueued.map((e) => `${e.kind}:${e.dedupeKey}`)).size).toBe(9);
    expect(new Set(h.enqueued.map((e) => e.dedupeKey)).size).toBe(3);
    for (const time of ['2026-12-18T07:00:00.000Z', '2026-12-18T07:00:10.000Z', '2026-12-18T07:00:20.000Z']) {
      expect(h.enqueued.filter((e) => e.dedupeKey.startsWith(`${time}:`)).map((e) => e.kind))
        .toEqual(['state', 'notify', 'rules']);
    }
  });

  it('writes no work when the batch inserted nothing, so a duplicate does not re-announce a position', async () => {
    const h = harness();
    h.tx.position.createMany = async () => ({ count: 0 });
    const writer = new PositionWriter(h.prisma as never, h.outbox);
    await writer.save(device, [record('2026-12-18T07:00:00Z')], 'live');
    expect(h.enqueued).toEqual([]);
  });

  it('writes nothing when the flag is off, so a deployment with the worker disabled cannot fill the queue', async () => {
    const h = harness();
    delete process.env.OUTBOX_ENABLED;
    const writer = new PositionWriter(h.prisma as never, h.outbox);
    await writer.save(device, [record('2026-12-18T07:00:00Z')], 'live');
    expect(h.calls).toEqual(['begin', 'position.createMany', 'position.upsert', 'commit']);
    expect(h.enqueued).toEqual([]);
  });

  it('writes nothing at all when no outbox is configured, which is the default', async () => {
    const h = harness();
    const writer = new PositionWriter(h.prisma as never);
    await writer.save(device, [record('2026-12-18T07:00:00Z')], 'live');
    expect(h.calls).toEqual(['begin', 'position.createMany', 'position.upsert', 'commit']);
  });
});

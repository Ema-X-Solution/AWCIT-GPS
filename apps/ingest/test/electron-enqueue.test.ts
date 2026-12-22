import { PositionWriter } from '../src/persistence/position-writer.service';

/**
 * The Electron queue is written by the transaction that stores the positions.
 *
 * This is the case worth a test of its own: an enqueue issued after the commit would pass a "rows
 * exist" check and still be wrong, because a crash between the two leaves a position the partner never
 * hears about and nothing that says so. The assertion is on the transaction itself - the store is
 * handed the same `tx` the positions were written on - and on the flag: with `ELECTRON_ENABLED` off,
 * nothing is queued at all.
 */
const device = {
  id: '11111111-1111-1111-1111-111111111111',
  imei: '869000000000777',
  vehicleId: '22222222-2222-2222-2222-222222222222',
  protocol: 'gt06',
  route: 'gateway',
  enabled: true,
} as never;

const record = (iso: string, gpsValid = true) => ({
  timestamp: new Date(iso),
  latitude: 24.7136,
  longitude: 46.6753,
  altitude: 12,
  heading: 45,
  satellites: 10,
  speedKmh: 80,
  gpsValid,
  attributes: { ignition: true },
  fingerprint: `v2:${iso}`,
}) as never;

const harness = () => {
  const calls: string[] = [];
  const tx = {
    position: { createMany: async () => { calls.push('position.createMany'); return { count: 1 }; } },
    traccarReceipt: { createMany: async () => ({ count: 0 }) },
    $executeRaw: async (strings: TemplateStringsArray) => {
      const sql = Array.isArray(strings) ? strings.join('?') : String(strings);
      calls.push(sql.includes('electron_outbox') ? 'electron.insert' : 'position.upsert');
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
  const queued: Array<{ deviceImei: string; records: Array<{ ts: Date; fingerprint: string; gpsValid: boolean }> }> = [];
  const electron = {
    enqueuePositions: async (t: unknown, d: { imei: string }, records: Array<{ ts: Date; fingerprint: string; gpsValid: boolean }>) => {
      if (t !== tx) throw new Error('the Electron queue was handed a different transaction than the positions');
      queued.push({ deviceImei: d.imei, records });
      await (t as { $executeRaw: (s: TemplateStringsArray) => Promise<number> }).$executeRaw`INSERT INTO electron_outbox VALUES (...)`;
      return records.length;
    },
  };
  return { calls, tx, prisma, electron, queued };
};

const save = (h: ReturnType<typeof harness>, records: unknown[]) =>
  new PositionWriter(h.prisma as never, undefined, h.electron as never).save(device, records as never);

describe('a stored batch and its Electron queue rows', () => {
  const previous = process.env.ELECTRON_ENABLED;

  afterEach(() => {
    if (previous === undefined) delete process.env.ELECTRON_ENABLED;
    else process.env.ELECTRON_ENABLED = previous;
  });

  it('writes the queue inside the positions transaction', async () => {
    process.env.ELECTRON_ENABLED = '1';
    const h = harness();
    await save(h, [record('2026-12-21T23:00:00Z')]);

    // The insert happened between begin and commit, on the same client, after the rows.
    expect(h.calls).toEqual(['begin', 'position.createMany', 'electron.insert', 'position.upsert', 'commit']);
    expect(h.queued).toHaveLength(1);
    expect(h.queued[0].deviceImei).toBe('869000000000777');
    expect(h.queued[0].records[0]).toMatchObject({ fingerprint: 'v2:2026-12-21T23:00:00Z', gpsValid: true });
  });

  it('writes nothing when the integration is off', async () => {
    delete process.env.ELECTRON_ENABLED;
    const h = harness();
    await save(h, [record('2026-12-21T23:00:00Z')]);

    expect(h.calls).not.toContain('electron.insert');
    expect(h.queued).toHaveLength(0);
  });

  it('carries the same fingerprint the position row is stored under, so a replay is one queued event', async () => {
    process.env.ELECTRON_ENABLED = '1';
    const h = harness();
    await save(h, [record('2026-12-21T23:05:00Z')]);
    // The record's own identity, exactly as the position row is stored under it.
    expect(h.queued[0].records.map((r) => r.fingerprint)).toEqual(['v2:2026-12-21T23:05:00Z']);
  });

  it('passes the fix flag through, so the database can leave an invalid fix out', async () => {
    process.env.ELECTRON_ENABLED = '1';
    const h = harness();
    await save(h, [record('2026-12-21T23:10:00Z', false)]);
    expect(h.queued[0].records[0].gpsValid).toBe(false);
  });
});

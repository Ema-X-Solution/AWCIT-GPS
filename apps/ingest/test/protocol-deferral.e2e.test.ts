import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { ReplayService } from '../src/forward/replay.service';
import { TraccarPositionsSql } from '../src/forward/traccar-positions-sql';
import { ForwardIngest } from '../src/forward/forward-ingest.service';
import { DeviceRepo } from '../src/persistence/device-repo.service';
import { ProtocolStatus } from '../src/persistence/protocol-status.service';

const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '869500000000078';
const TRACCAR_ID = 958;
const MINUTE_MS = 60_000;
const ROWS = 40;

/**
 * A protocol switched off in the middle of a replay.
 *
 * The requirement is narrow: stopping a family of devices must not lose a row, must not mark one as
 * done, and must not write a receipt for anything that was not stored. This drives the real
 * `ReplayService` and the real `DeviceRepo` over a stub Traccar table, switches the protocol off
 * between two chunks, and then switches it back on.
 */
run('replay defers on a switch that flips mid-pass', () => {
  const prisma: PrismaClient = createTestPrisma();
  let deviceId = '';
  const start = new Date('2026-12-16T10:00:00Z');

  class FakePositions {
    readonly paginates = true;
    rows = Array.from({ length: ROWS }, (_, i) => ({
      id: 6000 + i,
      deviceId: TRACCAR_ID,
      serverTime: new Date(start.getTime() + i * MINUTE_MS).toISOString(),
      fixTime: new Date(start.getTime() + i * MINUTE_MS).toISOString(),
      deviceTime: new Date(start.getTime() + i * MINUTE_MS).toISOString(),
      valid: true,
      latitude: 31.2 + i / 1000,
      longitude: 29.9 + i / 1000,
      altitude: 10,
      speed: 20,
      course: 90,
      attributes: {},
      protocol: 'gt06',
      deviceUniqueId: IMEI,
    }));

    async positions(
      _deviceId: number,
      from: Date,
      to: Date,
      opts: { limit?: number; after?: { serverTime: Date; id: number } } = {},
    ): Promise<Array<Record<string, unknown>>> {
      const inWindow = this.rows.filter((r) => {
        const at = new Date(r.serverTime as string).getTime();
        return at >= from.getTime() && at <= to.getTime() && (!opts.after || (r.id as number) > opts.after.id);
      });
      return inWindow.slice(0, opts.limit ?? inWindow.length);
    }
  }

  const stored: number[] = [];
  /** What a stored record carries: the Traccar position id, which is what makes a duplicate a duplicate. */
  const seen = new Set<number>();
  const ingest = {
    async ingest(records: Array<{ traccarPositionId?: bigint | null }>): Promise<{
      received: number;
      stored: number;
      duplicate: number;
      receipts: number;
      rejected: Array<{ identifier: string; reason: string; records: number }>;
    }> {
      const ids = records
        .map((r) => Number(r.traccarPositionId ?? 0))
        .filter((id) => Number.isFinite(id) && id > 0);
      const fresh = ids.filter((id) => !seen.has(id));
      for (const id of fresh) seen.add(id);
      if (fresh.length > 0) {
        await prisma.traccarReceipt.createMany({
          data: fresh.map((id) => ({ deviceId, traccarPositionId: BigInt(id), fixtime: new Date() })),
          skipDuplicates: true,
        });
        stored.push(...fresh);
      }
      return {
        received: records.length,
        stored: fresh.length,
        duplicate: ids.length - fresh.length,
        receipts: fresh.length,
        rejected: [],
      };
    },
  } as unknown as ForwardIngest;

  const positions = new FakePositions();

  const serviceWith = (status: { isActive: () => Promise<{ active: boolean; reason: string | null }> }, pageSize: number): ReplayService => {
    process.env.TRACCAR_TOKEN = 'test-token';
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_PAGE_SIZE = String(pageSize);
    process.env.REPLAY_CHUNK_MINUTES = '4';
    return new ReplayService(
      ingest,
      {} as never,
      positions as unknown as TraccarPositionsSql,
      new DeviceRepo(prisma as never, { mark: () => undefined } as never),
      prisma as never,
      status as unknown as ProtocolStatus,
      { save: async () => ({ stored: 0, duplicate: 0, unknown: 0 }) } as never,
    );
  };

  const receipts = async () => prisma.traccarReceipt.count({ where: { deviceId } });

  beforeAll(async () => {
    const existing = await prisma.device.findUnique({ where: { imei: IMEI } });
    if (existing) {
      await prisma.position.deleteMany({ where: { deviceId: existing.id } });
      await prisma.deviceReplayState.deleteMany({ where: { deviceId: existing.id } });
      await prisma.device.delete({ where: { imei: IMEI } });
    }
    const device = await prisma.device.create({ data: { imei: IMEI, route: 'gateway', protocol: 'gt06', traccarDeviceId: TRACCAR_ID } });
    deviceId = device.id;
    await prisma.traccarReceipt.deleteMany({ where: { deviceId } });
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'active', statusReason: null } });
  });

  afterAll(async () => {
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'active', statusReason: null } });
    await prisma.traccarReceipt.deleteMany({ where: { deviceId } });
    await prisma.deviceReplayState.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.$disconnect();
  });

  it('stops at the switch, advances nothing, and finishes the window when it is switched back on', async () => {
    let calls = 0;
    const flipping = {
      async isActive(): Promise<{ active: boolean; reason: string | null }> {
        calls += 1;
        // The gate is asked before the chunk and again before each page: allow the chunk and its first
        // page, then the operator has switched it off.
        return calls <= 2 ? { active: true, reason: null } : { active: false, reason: 'switched off mid-pass' };
      },
    };
    const to = new Date(start.getTime() + ROWS * MINUTE_MS);
    const first = await serviceWith(flipping, 4).run({ from: start, to, advanceCursor: true });
    expect(first.deferred).toBeGreaterThan(0);

    const afterFirst = stored.length;
    expect(afterFirst).toBeGreaterThan(0);
    expect(afterFirst).toBeLessThan(ROWS);
    // A receipt exists for exactly what was stored: the deferred rows carry none.
    expect(await receipts()).toBe(afterFirst);

    const active = { async isActive(): Promise<{ active: boolean; reason: string | null }> { return { active: true, reason: null }; } };
    const second = await serviceWith(active, 4).run({ from: start, to, advanceCursor: true });
    expect(second.deferred).toBe(0);
    // Nothing was skipped: the second run picked the window up from the deferred point and stored
    // every remaining row exactly once. Had the first run moved its position past the rows it did not
    // store, this total would be short - which is the failure the whole change exists to prevent.
    expect(stored.length).toBe(ROWS);
    expect(new Set(stored).size).toBe(stored.length);
    expect(await receipts()).toBe(ROWS);
  });
});

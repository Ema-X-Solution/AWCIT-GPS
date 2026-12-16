import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { ReplayService } from '../src/forward/replay.service';
import { TraccarPositionsSql } from '../src/forward/traccar-positions-sql';
import { ForwardIngest } from '../src/forward/forward-ingest.service';
import { DeviceRepo } from '../src/persistence/device-repo.service';
import { ProtocolStatus } from '../src/persistence/protocol-status.service';

const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '869500000000083';
const TRACCAR_ID = 983;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const RETENTION_HOURS = 168; // seven days, the deployment's setting
const SUSPENSION_DAYS = 30;
const ROWS = 10;

/**
 * A month switched off, with the deployment's retention at seven days.
 *
 * The rows of that month are still in Traccar and still have no receipt. The retention floor is the
 * window this service is willing to read for a device it has never seen; applying it to a device that
 * has a cursor would walk past everything older than a week and call it caught up - data lost because
 * somebody pressed suspend. This proves the cursor wins, and that the recovery is still bounded and
 * resumable: several passes, a restart in the middle, and every row stored exactly once.
 */
run('a long suspension is recovered, not skipped', () => {
  const prisma: PrismaClient = createTestPrisma();
  let deviceId = '';
  const cursorAt = new Date(Date.now() - SUSPENSION_DAYS * DAY_MS);
  const rows = Array.from({ length: ROWS }, (_, i) => ({
    id: 9000 + i,
    deviceId: TRACCAR_ID,
    serverTime: new Date(cursorAt.getTime() + (i + 1) * HOUR_MS).toISOString(),
    fixTime: new Date(cursorAt.getTime() + (i + 1) * HOUR_MS).toISOString(),
    deviceTime: new Date(cursorAt.getTime() + (i + 1) * HOUR_MS).toISOString(),
    valid: true,
    latitude: 31.4 + i / 1000,
    longitude: 29.7 + i / 1000,
    altitude: 10,
    speed: 30,
    course: 90,
    attributes: {},
    protocol: 'gt06',
    deviceUniqueId: IMEI,
  }));

  class FakePositions {
    readonly paginates = true;
    async positions(
      _deviceId: number,
      from: Date,
      to: Date,
      opts: { limit?: number; after?: { serverTime: Date; id: number } } = {},
    ): Promise<Array<Record<string, unknown>>> {
      const inWindow = rows.filter((r) => {
        const at = new Date(r.serverTime as string).getTime();
        return at >= from.getTime() && at <= to.getTime() && (!opts.after || (r.id as number) > opts.after.id);
      });
      return inWindow.slice(0, opts.limit ?? inWindow.length);
    }
  }

  const stored = new Set<number>();
  const ingest = {
    async ingest(records: Array<{ traccarPositionId?: bigint | null }>): Promise<{
      received: number;
      stored: number;
      duplicate: number;
      receipts: number;
      rejected: Array<{ identifier: string; reason: string; records: number }>;
    }> {
      const ids = records.map((r) => Number(r.traccarPositionId ?? 0)).filter((id) => id > 0);
      const fresh = ids.filter((id) => !stored.has(id));
      for (const id of fresh) stored.add(id);
      if (fresh.length > 0) {
        await prisma.traccarReceipt.createMany({
          data: fresh.map((id) => ({ deviceId, traccarPositionId: BigInt(id), fixtime: new Date() })),
          skipDuplicates: true,
        });
      }
      return { received: records.length, stored: fresh.length, duplicate: ids.length - fresh.length, receipts: fresh.length, rejected: [] };
    },
  } as unknown as ForwardIngest;

  const positions = new FakePositions();
  const active = { async isActive() { return { active: true, reason: null }; } } as unknown as ProtocolStatus;

  const build = (): ReplayService => {
    process.env.TRACCAR_TOKEN = 'test-token';
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_READER = 'sql';
    process.env.REPLAY_RETENTION_HOURS = String(RETENTION_HOURS);
    process.env.REPLAY_PAGE_SIZE = '2';
    process.env.REPLAY_CHUNK_MINUTES = '240';
    // A small allowance: the month arrives over several passes instead of one.
    process.env.REPLAY_SWEEP_MAX_PER_DEVICE = '4';
    return new ReplayService(
      ingest,
      {} as never,
      positions as unknown as TraccarPositionsSql,
      new DeviceRepo(prisma as never, { mark: () => undefined } as never),
      prisma as never,
      active,
    );
  };

  const receipts = () => prisma.traccarReceipt.count({ where: { deviceId } });

  beforeAll(async () => {
    const existing = await prisma.device.findUnique({ where: { imei: IMEI } });
    if (existing) {
      await prisma.position.deleteMany({ where: { deviceId: existing.id } });
      await prisma.traccarReceipt.deleteMany({ where: { deviceId: existing.id } });
      await prisma.deviceReplayState.deleteMany({ where: { deviceId: existing.id } });
      await prisma.device.delete({ where: { imei: IMEI } });
    }
    const device = await prisma.device.create({ data: { imei: IMEI, route: 'gateway', protocol: 'gt06', traccarDeviceId: TRACCAR_ID } });
    deviceId = device.id;
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'active', statusReason: null } });
    // The position this device reached before it was switched off, a month ago.
    await prisma.deviceReplayState.create({
      data: { deviceId, cursorServerTime: cursorAt, cursorPositionId: 8999, lastTo: cursorAt },
    });
  });

  afterAll(async () => {
    await prisma.traccarReceipt.deleteMany({ where: { deviceId } });
    await prisma.deviceReplayState.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.$disconnect();
  });

  it('reads past the retention floor from the cursor, in bounded passes, across a restart', async () => {
    const to = new Date(cursorAt.getTime() + (ROWS + 2) * HOUR_MS);

    // Pass 1 covers only the first hours of the month: a bounded window, and a fresh service for pass 2,
    // because a restart between passes is the normal case.
    const partial = new Date(cursorAt.getTime() + 4 * HOUR_MS);
    await build().run({ to: partial, advanceCursor: true });
    const afterFirst = stored.size;
    await build().run({ to, advanceCursor: true });

    // Everything the retention floor would have hidden is recovered, and nothing is stored twice.
    expect(stored.size).toBe(ROWS);
    expect(await receipts()).toBe(ROWS);
    // The passes really were bounded: the first one did not swallow the whole month at once.
    expect(afterFirst).toBeGreaterThan(0);
    expect(afterFirst).toBeLessThan(ROWS);
  }, 60_000);
});

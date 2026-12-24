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

/**
 * A month switched off, read with `to` at now and the deployment's retention at seven days.
 *
 * This is the case a retention floor gets wrong. The floor exists for a device the service has never
 * seen: a year of history for a new device is a stampede, not a recovery. A device that has a cursor
 * is different - its cursor is where its last proven row is, and after a month switched off the rows
 * of that month are still in Traccar with no receipt. The rows here are spread across the whole gap,
 * and four of the six sit **outside** the retention window measured from `to`. If the floor were
 * applied to the cursor, `windowStart` would begin at `to - retention` and walk past those four for
 * good: the device would look caught up and the data would be gone.
 *
 * The gap is 30 days, the retention is 7, and `to` is now: the floor is 23 days after the cursor, so
 * nothing about the fixture lets a floor-clamped start reach the rows it must not miss.
 *
 * The recovery is still bounded and resumable: a small allowance, several passes, a fresh service
 * between passes, every row stored exactly once.
 */
run('a long suspension is recovered from the cursor, not from the retention floor', () => {
  const prisma: PrismaClient = createTestPrisma();
  let deviceId = '';
  let cursorAt = new Date();
  let to = new Date();
  /** Hours after the cursor: four rows outside a seven-day floor measured from `to`, two inside it. */
  const ROW_HOURS = [5, 100, 300, 500, 620, 700];
  const ROWS = ROW_HOURS.length;
  const rows: Array<Record<string, unknown>> = [];

  class FakePositions {
    readonly paginates = true;
    calls = 0;
    async positions(
      _deviceId: number,
      from: Date,
      to: Date,
      opts: { limit?: number; after?: { serverTime: Date; id: number } } = {},
    ): Promise<Array<Record<string, unknown>>> {
      this.calls++;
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
  const active = { async isActive() { return { active: true, reason: null }; } } as unknown as ProtocolStatus;

  const build = (): ReplayService => {
    process.env.TRACCAR_TOKEN = 'test-token';
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_READER = 'sql';
    process.env.REPLAY_RETENTION_HOURS = String(RETENTION_HOURS);
    process.env.REPLAY_PAGE_SIZE = '2';
    process.env.REPLAY_CHUNK_MINUTES = '240';
    // Two positions per pass: the month arrives over several bounded passes, not one.
    process.env.REPLAY_MAX_POSITIONS = '2';
    // The periodic pass is what this test measures. The sweep is off, so a row can only be stored by
    // the cursor walk, which is the path the retention floor decides.
    process.env.REPLAY_SWEEP_ENABLED = '0';
    return new ReplayService(
      ingest,
      {} as never,
      positions as unknown as TraccarPositionsSql,
      new DeviceRepo(prisma as never, { mark: () => undefined } as never),
      prisma as never,
      active,
      { save: async () => ({ stored: 0, duplicate: 0, unknown: 0 }) } as never,
    );
  };

  const receipts = () => prisma.traccarReceipt.count({ where: { deviceId } });

  beforeAll(async () => {
    cursorAt = new Date(Date.now() - SUSPENSION_DAYS * DAY_MS);
    to = new Date();
    for (const [i, hours] of ROW_HOURS.entries()) {
      const at = new Date(cursorAt.getTime() + hours * HOUR_MS);
      rows.push({
        id: 9_000 + i,
        deviceId: TRACCAR_ID,
        serverTime: at.toISOString(),
        fixTime: at.toISOString(),
        deviceTime: at.toISOString(),
        valid: true,
        latitude: 31.4 + i / 1000,
        longitude: 29.7 + i / 1000,
        altitude: 10,
        speed: 30,
        course: 90,
        attributes: {},
        protocol: 'gt06',
        deviceUniqueId: IMEI,
      });
    }

    const existing = await prisma.device.findUnique({ where: { imei: IMEI } });
    if (existing) {
      await prisma.position.deleteMany({ where: { deviceId: existing.id } });
      await prisma.traccarReceipt.deleteMany({ where: { deviceId: existing.id } });
      await prisma.deviceReplayState.deleteMany({ where: { deviceId: existing.id } });
      await prisma.device.delete({ where: { imei: IMEI } });
    }
    const device = await prisma.device.create({
      data: { imei: IMEI, route: 'gateway', protocol: 'gt06', traccarDeviceId: TRACCAR_ID },
    });
    deviceId = device.id;
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'active', statusReason: null } });
    // The position this device reached before it was switched off, a month ago.
    await prisma.deviceReplayState.create({
      data: { deviceId, cursorServerTime: cursorAt, cursorPositionId: 8_999, lastTo: cursorAt },
    });
  });

  afterAll(async () => {
    await prisma.traccarReceipt.deleteMany({ where: { deviceId } });
    await prisma.deviceReplayState.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.$disconnect();
  });

  it('starts at the cursor, not at to minus the retention, and finishes the month in bounded passes', async () => {
    // The floor a clamped start would use, measured the way the service measures it: from `to`.
    const floor = new Date(to.getTime() - RETENTION_HOURS * HOUR_MS);
    const outsideFloor = rows.filter((r) => new Date(r.serverTime as string) < floor);
    expect(outsideFloor).toHaveLength(4);

    let passes = 0;
    // A fresh service each pass: a restart between passes is the normal case, not a special one.
    while (stored.size < ROWS && passes < ROWS + 2) {
      await build().run({ to, advanceCursor: true });
      passes++;
    }

    expect(passes).toBeGreaterThan(1);
    // Every row recovered, including the four the retention floor would have hidden for good.
    expect(stored.size).toBe(ROWS);
    expect(await receipts()).toBe(ROWS);

    // The walk really started at the cursor: the oldest row, five hours after it, was read.
    expect(stored.has(9_000)).toBe(true);
    // And it moved: the saved cursor is the last row, not the one it started from.
    const state = await prisma.deviceReplayState.findUnique({ where: { deviceId } });
    expect(state?.cursorPositionId?.toString()).toBe('9005');
  }, 120_000);
});

import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { AppModule } from '../src/app.module';
import { ReplayService } from '../src/forward/replay.service';
import { TraccarClient } from '../src/forward/traccar-client';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '869300000000778';
const TRACCAR_ID = 902;

/**
 * The live GT06 device left 27 Traccar positions behind for 26 records, because one fix was stored
 * twice under two position ids (4 and 5 on the server, same fix time, same coordinates).
 *
 * Two things have to hold at once here:
 *  - the duplicate is one record, so replay stores 26 and calls the second copy a duplicate;
 *  - the duplicate is its own Traccar position, so it gets its own receipt and retention may delete
 *    it on that receipt alone, without touching the record it duplicated.
 *
 * A replay that receipted only what it stored would leave position 5 in Traccar forever. A replay
 * that stored the copy again would give the operator two records for one fix.
 */
run('one duplicated fix: 27 Traccar positions, 26 records, 27 receipts', () => {
  const prisma: PrismaClient = createTestPrisma();
  let app: INestApplicationContext;
  let replay: ReplayService;
  let deviceId: string;
  let rows: Array<Record<string, unknown>> = [];
  const base = new Date(Date.now() - 30 * 60_000);
  const UNIQUE = 26;
  const POSITIONS = 27;

  const position = (id: number, fixTime: Date, lat: number, lon: number, serverOffset = 3_000) => ({
    id,
    deviceId: TRACCAR_ID,
    protocol: 'gt06',
    serverTime: new Date(fixTime.getTime() + serverOffset).toISOString(),
    deviceTime: fixTime.toISOString(),
    fixTime: fixTime.toISOString(),
    valid: true,
    latitude: lat,
    longitude: lon,
    altitude: 10,
    speed: 12.25,
    course: 45,
    attributes: { sat: 9, ignition: true },
  });

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_READER = 'api';
    process.env.LINKING_ENABLED = '0';
    process.env.TRACCAR_TOKEN = 'duplicate-pair-token';
    process.env.REPLAY_INTERVAL_SECONDS = '3600';
    process.env.REPLAY_CHUNK_MINUTES = '1440';
    process.env.REPLAY_RETENTION_HOURS = '168';
    process.env.REPLAY_OVERLAP_MINUTES = '5';
    process.env.REPLAY_SWEEP_LOOKBACK_MINUTES = '120';
    process.env.REPLAY_SWEEP_GRACE_SECONDS = '0';
    process.env.LINK_INTERVAL_SECONDS = '3600';

    const existing = await prisma.device.findUnique({ where: { imei: IMEI } });
    if (existing) {
      await prisma.position.deleteMany({ where: { deviceId: existing.id } });
      await prisma.traccarReceipt.deleteMany({ where: { deviceId: existing.id } });
      await prisma.deviceReplayState.deleteMany({ where: { deviceId: existing.id } });
      await prisma.device.delete({ where: { id: existing.id } });
    }
    const vehicle = await prisma.vehicle.create({ data: { name: 'Duplicate pair truck' } });
    const device = await prisma.device.create({
      data: { imei: IMEI, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06', traccarDeviceId: TRACCAR_ID },
    });
    deviceId = device.id;

    // 26 distinct fixes; the first one is stored twice by Traccar under two position ids, the way
    // the live device's first fix was (positions 4 and 5 on the server).
    const first = { fix: base, lat: 24.945346666666666, lon: 24.017622222222222 };
    rows.push(position(4, first.fix, first.lat, first.lon, 3_000));
    rows.push(position(5, first.fix, first.lat, first.lon, 3_000));
    for (let i = 1; i < UNIQUE; i += 1) {
      const fix = new Date(base.getTime() + i * 3_000);
      rows.push(position(170 + i, fix, 24.75 + i * 0.0002, 46.63 + i * 0.0002));
    }

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarClient)
      .useValue({
        positions: async (_deviceId: number, from: Date, to: Date) =>
          rows.filter((r) => {
            const at = new Date(r.serverTime as string).getTime();
            return at >= from.getTime() && at <= to.getTime();
          }),
        createDevice: async () => null,
      })
      .compile();
    app = await moduleRef.init();
    replay = app.get(ReplayService);
  });

  afterAll(async () => {
    await app?.close();
    await prisma.position.deleteMany({ where: { deviceId } });
    await prisma.traccarReceipt.deleteMany({ where: { deviceId } });
    await prisma.deviceReplayState.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Duplicate pair truck' } });
    await prisma.$disconnect();
  });

  it('reads 27 positions and stores 26 records, counting the duplicated fix once', async () => {
    expect(rows.length).toBe(POSITIONS);
    const summary = await replay.run({ to: new Date(base.getTime() + 60 * 60_000) });
    expect(summary.read).toBe(POSITIONS);
    expect(summary.stored).toBe(UNIQUE);
    expect(summary.duplicate).toBe(POSITIONS - UNIQUE);
    expect(await prisma.position.count({ where: { deviceId } })).toBe(UNIQUE);
  });

  it('gives the duplicated fix its own receipt, so retention can delete it independently', async () => {
    const receipts = await prisma.traccarReceipt.findMany({
      where: { deviceId },
      select: { traccarPositionId: true, fixtime: true },
      orderBy: { traccarPositionId: 'asc' },
    });
    expect(receipts.length).toBe(POSITIONS);
    expect(receipts.map((r) => r.traccarPositionId.toString())).toEqual(['4', '5', ...Array.from({ length: UNIQUE - 1 }, (_v, i) => String(171 + i))]);
    // Both receipts describe the same fix, which is the point: one record, two provable positions.
    expect(receipts[0].fixtime.getTime()).toBe(receipts[1].fixtime.getTime());
  });

  it('adds no record and no receipt when replay runs again', async () => {
    const before = await prisma.traccarReceipt.count({ where: { deviceId } });
    const summary = await replay.run({ to: new Date(base.getTime() + 60 * 60_000) });
    expect(summary.stored).toBe(0);
    expect(summary.duplicate).toBe(0);
    expect(await prisma.position.count({ where: { deviceId } })).toBe(UNIQUE);
    expect(await prisma.traccarReceipt.count({ where: { deviceId } })).toBe(before);
  });

  it('holds every record when Traccar drops the positions their receipts covered', async () => {
    rows = [];
    const summary = await replay.run({ to: new Date(base.getTime() + 90 * 60_000) });
    expect(summary.stored).toBe(0);
    expect(await prisma.position.count({ where: { deviceId } })).toBe(UNIQUE);
  });
});

import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { AppModule } from '../src/app.module';
import { ReplayService } from '../src/forward/replay.service';
import { TraccarClient } from '../src/forward/traccar-client';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '869300000000777';
const TRACCAR_ID = 901;

/**
 * A device that resends: more Traccar positions than the records they describe.
 *
 * The live GT06 test left 164 Traccar positions behind for 104 records we stored, because the
 * device resent the same fixes and Traccar stored each copy under its own position id. Replay has
 * to hold both numbers apart: every position it reads is proven (a receipt), while the record it
 * describes is stored once (the fingerprint).
 *
 * This is the case the retention policy depends on. Retention may delete a Traccar row only when a
 * receipt proves we hold it, and a duplicate write leaves no second row behind - so the receipt,
 * not the row count, is what has to cover all 164 positions. If replay receipted only the 104 rows
 * it stored, the 60 copies would be held in Traccar forever.
 */
run('receipts cover every Traccar position while records are stored once', () => {
  const prisma: PrismaClient = createTestPrisma();
  let app: INestApplicationContext;
  let replay: ReplayService;
  let deviceId: string;
  let rows: Array<Record<string, unknown>> = [];
  const base = new Date(Date.now() - 40 * 60_000);
  const UNIQUE = 104;
  const COPIES = 60;

  const position = (id: number, fixTime: Date, lat: number, lon: number) => ({
    id,
    deviceId: TRACCAR_ID,
    protocol: 'gt06',
    serverTime: new Date(fixTime.getTime() + 3_000).toISOString(),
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
    process.env.TRACCAR_TOKEN = 'receipts-vs-records-token';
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
    const vehicle = await prisma.vehicle.create({ data: { name: 'Resend truck' } });
    const device = await prisma.device.create({
      data: { imei: IMEI, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06', traccarDeviceId: TRACCAR_ID },
    });
    deviceId = device.id;

    // 104 distinct fixes, then 60 resends of the first 60: same content, a new Traccar id.
    let id = 5000;
    const unique: Array<{ fix: Date; lat: number; lon: number }> = [];
    for (let i = 0; i < UNIQUE; i += 1) {
      const fix = new Date(base.getTime() + i * 20_000);
      const lat = 24.75 + i * 0.0002;
      const lon = 46.63 + i * 0.0002;
      unique.push({ fix, lat, lon });
      rows.push(position(id, fix, lat, lon));
      id += 1;
    }
    for (let i = 0; i < COPIES; i += 1) {
      const u = unique[i];
      rows.push(position(id, u.fix, u.lat, u.lon));
      id += 1;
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
    await prisma.vehicle.deleteMany({ where: { name: 'Resend truck' } });
    await prisma.$disconnect();
  });

  it('reads 164 positions, stores 104 records and counts the 60 resends as duplicates', async () => {
    expect(rows.length).toBe(UNIQUE + COPIES);
    const summary = await replay.run({ to: new Date(base.getTime() + 60 * 60_000) });
    // `read` counts every chunk the pass walked, so it is not the position count; what has to
    // balance is what the pass did with the positions it read.
    expect(summary.read).toBeGreaterThanOrEqual(UNIQUE + COPIES);
    expect(summary.stored).toBe(UNIQUE);
    expect(summary.duplicate).toBe(COPIES);
    expect(summary.rejected).toBe(0);
    expect(summary.unaccounted).toBe(0);
    expect(await prisma.position.count({ where: { deviceId } })).toBe(UNIQUE);
  });

  it('writes a receipt for every position it read, resends included', async () => {
    // The receipt is the claim "we hold this Traccar position". A resend is held by the record it
    // duplicated, so its receipt is just as true as the first copy's - and it is what lets
    // retention delete that Traccar row instead of holding it forever.
    expect(await prisma.traccarReceipt.count({ where: { deviceId } })).toBe(UNIQUE + COPIES);
    const ids = await prisma.traccarReceipt.findMany({ where: { deviceId }, select: { traccarPositionId: true } });
    expect(new Set(ids.map((r) => r.traccarPositionId.toString())).size).toBe(UNIQUE + COPIES);
  });

  it('proves the same records again on a second pass without adding a row or losing a receipt', async () => {
    const before = await prisma.traccarReceipt.count({ where: { deviceId } });
    const summary = await replay.run({ to: new Date(base.getTime() + 60 * 60_000) });
    expect(summary.stored).toBe(0);
    expect(await prisma.position.count({ where: { deviceId } })).toBe(UNIQUE);
    expect(await prisma.traccarReceipt.count({ where: { deviceId } })).toBe(before);
  });

  it('leaves the records in place when Traccar deletes the positions they were read from', async () => {
    // What retention does after this: it deletes the 164 rows the receipts cover. Our copy is the
    // only copy left, which is exactly what the receipts promised.
    rows = [];
    const summary = await replay.run({ to: new Date(base.getTime() + 90 * 60_000) });
    expect(summary.stored).toBe(0);
    expect(summary.sweptMissing).toBe(0);
    expect(await prisma.position.count({ where: { deviceId } })).toBe(UNIQUE);
  });
});

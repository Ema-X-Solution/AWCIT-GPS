import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { AppModule } from '../src/app.module';
import { ReplayService } from '../src/forward/replay.service';
import { TraccarClient } from '../src/forward/traccar-client';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '869300000000001';
const TRACCAR_ID = 900;

/**
 * The cursor is (serverTime, positionId), and the sweep is what covers what a cursor cannot.
 *
 * The three cases here are the ones a time-only cursor gets wrong:
 *  - two rows committed in the same millisecond: only the id can order them;
 *  - a row committed late with an earlier serverTime: the cursor is already past it;
 *  - a row with position id 0, which must never get a receipt, because there is nothing to prove.
 */
run('replay cursor and receipt sweep', () => {
  const prisma: PrismaClient = createTestPrisma();
  let app: INestApplicationContext;
  let replay: ReplayService;
  let deviceId: string;
  let rows: Array<Record<string, unknown>> = [];
  let clock = new Date();

  const position = (id: number, serverTime: Date) => ({
    id,
    deviceId: TRACCAR_ID,
    protocol: 'gt06',
    serverTime: serverTime.toISOString(),
    deviceTime: serverTime.toISOString(),
    fixTime: serverTime.toISOString(),
    valid: true,
    latitude: 24.7 + id / 100000,
    longitude: 46.6,
    altitude: 10,
    speed: 10,
    course: 90,
    attributes: { sat: 9 },
  });

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_READER = 'api';
    process.env.LINKING_ENABLED = '0';
    process.env.TRACCAR_TOKEN = 'cursor-test-token';
    process.env.REPLAY_INTERVAL_SECONDS = '3600';
    process.env.REPLAY_CHUNK_MINUTES = '1440';
    process.env.REPLAY_RETENTION_HOURS = '168';
    process.env.REPLAY_OVERLAP_MINUTES = '5';
    process.env.REPLAY_SWEEP_LOOKBACK_MINUTES = '120';
    // Nothing is "in flight" in this test: a row with no receipt is late by definition here.
    process.env.REPLAY_SWEEP_GRACE_SECONDS = '0';
    process.env.LINK_INTERVAL_SECONDS = '3600';

    await prisma.device.deleteMany({ where: { imei: IMEI } });
    const vehicle = await prisma.vehicle.create({ data: { name: 'Cursor truck' } });
    const device = await prisma.device.create({
      data: { imei: IMEI, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06', traccarDeviceId: TRACCAR_ID },
    });
    deviceId = device.id;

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
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Cursor truck' } });
    await prisma.$disconnect();
  });

  it('stores two rows that share a serverTime and moves the cursor to the higher id', async () => {
    clock = new Date(Date.now() - 60 * 60_000);
    rows = [position(101, clock), position(102, clock)];
    const summary = await replay.run({ to: new Date(clock.getTime() + 60_000) });
    expect(summary.stored).toBe(2);

    const state = await prisma.deviceReplayState.findUnique({ where: { deviceId } });
    // eslint-disable-next-line no-console
    console.log('DEBUG summary', JSON.stringify(summary), 'state', JSON.stringify(state, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
    expect(state?.cursorServerTime?.toISOString()).toBe(clock.toISOString());
    expect(state?.cursorPositionId?.toString()).toBe('102');
  });

  it('skips both rows on the next pass instead of re-submitting them', async () => {
    const summary = await replay.run({ to: new Date(clock.getTime() + 60_000) });
    expect(summary.stored).toBe(0);
    expect(summary.alreadyRead).toBe(2);
    expect(await prisma.position.count({ where: { deviceId } })).toBe(2);
  });

  it('recovers a row committed late with an earlier serverTime, which the cursor is already past', async () => {
    // Committed after the cursor moved, with a serverTime 30 minutes before it: a plain time cursor
    // never looks there again. The sweep re-reads behind the cursor and finds it has no receipt.
    const late = position(100, new Date(clock.getTime() - 30 * 60_000));
    rows = [...rows, late];

    // The periodic pass itself does not see it: its window starts 5 minutes before the cursor.
    // The sweep that runs behind every periodic pass does, and recovers it in the same run.
    const periodic = await replay.run({ to: new Date(clock.getTime() + 60_000) });
    expect(periodic.stored).toBe(0);
    expect(periodic.sweptMissing).toBe(1);
    expect(periodic.sweptLate).toBe(1);
    expect(await prisma.position.count({ where: { deviceId } })).toBe(3);

    // Asked again, there is nothing missing: the receipt is what says so.
    const sweep = await replay.sweepReceipts(new Date(clock.getTime() + 60_000));
    expect(sweep.missing).toBe(0);
    // And it is proven now: the receipt is the evidence that Traccar's copy is held by us.
    const receipt = await prisma.traccarReceipt.findUnique({
      where: { deviceId_traccarPositionId: { deviceId, traccarPositionId: BigInt(100) } },
    });
    expect(receipt).not.toBeNull();
  });

  it('writes no receipt for a position id 0 and never counts it as missing', async () => {
    rows = [...rows, { ...position(0, new Date(clock.getTime() - 40 * 60_000)) }];
    const before = await prisma.traccarReceipt.count({ where: { deviceId } });
    const sweep = await replay.sweepReceipts(new Date(clock.getTime() + 60_000));
    expect(sweep.missing).toBe(0);
    expect(await prisma.traccarReceipt.count({ where: { deviceId } })).toBe(before);
  });

  it('reports the sweep it just ran, not the first one', () => {
    // The last sweep found nothing missing, because the recovery above proved the rows; the metrics
    // must follow the latest pass or an operator would chase a gap that has already been closed.
    const metrics = replay.sweepMetrics();
    expect(metrics?.missing).toBe(0);
    expect(metrics?.late).toBe(0);
    expect(metrics?.swept).toBeGreaterThan(0);
  });
});

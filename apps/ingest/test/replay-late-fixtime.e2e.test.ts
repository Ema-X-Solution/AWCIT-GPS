import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { AppModule } from '../src/app.module';
import { ReplayService } from '../src/forward/replay.service';
import { TraccarClient } from '../src/forward/traccar-client';
import { TraccarPositionsSql } from '../src/forward/traccar-positions-sql';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

/**
 * The late upload: a tracker that was offline for ten days sends its buffer on reconnect.
 *
 * Traccar commits every one of those rows now, so their `serverTime` is current and their `fixTime`
 * is ten days old. The replay cursor moves in `serverTime`, which is what makes this recoverable at
 * all - but Traccar's REST API answers `/api/positions` filtered by `fixTime` (PositionUtil in
 * 6.18.1 compares `fixtime` with `from`/`to`), so the API cannot see a row the cursor is standing on.
 *
 * Both halves are asserted here, on purpose:
 *  - the API reader loses these rows (this is what the deployed build did, and the test says so out
 *    loud instead of hiding it behind a stub that filters the friendlier clock);
 *  - the table reader recovers them, because `tc_positions.servertime` is the cursor's clock.
 *
 * The fixture keeps `fixTime` ten days behind `serverTime` and starts the cursor one minute before
 * the rows were committed, which is exactly the state after a device reconnects.
 */
const IMEI = '869400000000002';
const TRACCAR_ID = 951;
const RECORDS = 6;
const DAY_MS = 24 * 3_600_000;
const MINUTE_MS = 60_000;

interface Fixture {
  /** Traccar's rows: ten-day-old fixes, committed now. */
  positions: Array<Record<string, unknown>>;
  /** The instant the rows were committed, and the cursor the device resumes from. */
  committedAt: Date;
  cursorAt: Date;
}

const fixture = (): Fixture => {
  const committedAt = new Date();
  const cursorAt = new Date(committedAt.getTime() - MINUTE_MS);
  const positions = Array.from({ length: RECORDS }, (_, i) => {
    const fix = new Date(committedAt.getTime() - 10 * DAY_MS + i * MINUTE_MS);
    const server = new Date(committedAt.getTime() - (RECORDS - i) * 1000);
    return {
      id: 700 + i,
      deviceId: TRACCAR_ID,
      protocol: 'gt06',
      deviceTime: fix.toISOString(),
      fixTime: fix.toISOString(),
      serverTime: server.toISOString(),
      valid: true,
      latitude: 24.71 + i / 10_000,
      longitude: 46.61 + i / 10_000,
      altitude: 10,
      speed: 21.6, // knots, as Traccar stores it
      course: 90,
      attributes: { sat: 9 },
    };
  });
  return { positions, committedAt, cursorAt };
};

/** Shared fixture work: one device, one vehicle, one cursor row, cleared afterwards. */
function harness(fx: Fixture) {
  const prisma: PrismaClient = createTestPrisma();
  let app: INestApplicationContext;
  let replay: ReplayService;
  let deviceId = '';
  let vehicleId = '';

  const rows = () => prisma.position.count({ where: { deviceId } });
  const receipts = () => prisma.traccarReceipt.count({ where: { deviceId } });

  return {
    prisma,
    get app() {
      return app;
    },
    get replay() {
      return replay;
    },
    get deviceId() {
      return deviceId;
    },
    get vehicleId() {
      return vehicleId;
    },
    rows,
    receipts,
    async clear() {
      await prisma.position.deleteMany({ where: { deviceId } });
      await prisma.traccarReceipt.deleteMany({ where: { deviceId } });
      await prisma.deviceReplayState.deleteMany({ where: { deviceId } });
      await prisma.replayRejection.deleteMany({ where: { deviceId } });
    },
    async start(compile: (builder: ReturnType<typeof Test.createTestingModule>) => void): Promise<void> {
      await prisma.device.deleteMany({ where: { imei: IMEI } });
      const vehicle = await prisma.vehicle.create({
        data: { name: 'Late fix truck', lastLat: 24.9, lastLon: 46.7, lastPositionAt: new Date(fx.committedAt.getTime() - 500) },
      });
      vehicleId = vehicle.id;
      const device = await prisma.device.create({
        data: { imei: IMEI, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06', traccarDeviceId: TRACCAR_ID },
      });
      deviceId = device.id;
      // The device has been read up to a minute ago: the cursor is where a healthy device's is.
      await prisma.deviceReplayState.create({
        data: { deviceId, cursorServerTime: fx.cursorAt, cursorPositionId: BigInt(699) },
      });
      const builder = Test.createTestingModule({ imports: [AppModule] });
      compile(builder);
      app = await builder.compile();
      await app.init();
      replay = app.get(ReplayService);
    },
    async stop(): Promise<void> {
      await app?.close();
      await prisma.position.deleteMany({ where: { deviceId } });
      await prisma.traccarReceipt.deleteMany({ where: { deviceId } });
      await prisma.deviceReplayState.deleteMany({ where: { deviceId } });
      await prisma.replayRejection.deleteMany({ where: { deviceId } });
      await prisma.device.deleteMany({ where: { imei: IMEI } });
      await prisma.vehicle.deleteMany({ where: { name: 'Late fix truck' } });
      await prisma.$disconnect();
    },
  };
}

const replayEnv = (reader: 'api' | 'sql'): void => {
  process.env.INGEST_PORT = '0';
  process.env.FORWARD_PORT = '0';
  process.env.REPLAY_ENABLED = '1';
  process.env.REPLAY_READER = reader;
  process.env.LINKING_ENABLED = '0';
  process.env.TRACCAR_TOKEN = 'late-fix-token';
  process.env.REPLAY_INTERVAL_SECONDS = '3600';
  process.env.REPLAY_CHUNK_MINUTES = '1440';
  process.env.REPLAY_OVERLAP_MINUTES = '5';
  process.env.REPLAY_RETENTION_HOURS = '264'; // eleven days: the fixes are inside the window
  process.env.REPLAY_SWEEP_ENABLED = '0'; // the sweep is receipt-sweep.e2e.test.ts's subject
  process.env.LINK_INTERVAL_SECONDS = '3600';
  if (reader === 'sql') process.env.TRACCAR_REPLAY_DB_URL = 'postgresql://read-only@traccar.invalid:5432/traccar';
  else delete process.env.TRACCAR_REPLAY_DB_URL;
};

const clearEnv = (): void => {
  for (const key of [
    'REPLAY_ENABLED', 'REPLAY_READER', 'LINKING_ENABLED', 'TRACCAR_TOKEN', 'REPLAY_RETENTION_HOURS',
    'REPLAY_CHUNK_MINUTES', 'REPLAY_OVERLAP_MINUTES', 'REPLAY_SWEEP_ENABLED', 'REPLAY_INTERVAL_SECONDS',
    'LINK_INTERVAL_SECONDS', 'TRACCAR_REPLAY_DB_URL', 'INGEST_PORT', 'FORWARD_PORT',
  ]) delete process.env[key];
};

run('a device uploading ten-day-old fixes now (the reader decides whether they survive)', () => {
  it('the API reader cannot see them: Traccar filters /api/positions by fixTime, so they are lost', async () => {
    const fx = fixture();
    replayEnv('api');
    const h = harness(fx);
    await h.start((builder) => {
      builder.overrideProvider(TraccarClient).useValue({
        // The real API's filter: by fixTime. Written to match PositionUtil, not our cursor.
        positions: async (_id: number, from: Date, to: Date) =>
          fx.positions.filter((p) => {
            const t = new Date(p.fixTime as string).getTime();
            return t >= from.getTime() && t <= to.getTime();
          }),
        createDevice: async () => null,
      });
    });
    const summary = await h.replay.run({ to: new Date(fx.committedAt.getTime() + 60_000) });
    // The gap, stated as a number: nothing read, nothing stored, and the cursor moves past the rows.
    expect(summary.read).toBe(0);
    expect(summary.stored).toBe(0);
    expect(await h.rows()).toBe(0);
    expect(await h.receipts()).toBe(0);
    await h.stop();
    clearEnv();
  });

  it('the table reader recovers all of them, proves each with a receipt, and leaves the live marker alone', async () => {
    const fx = fixture();
    replayEnv('sql');
    const h = harness(fx);
    await h.start((builder) => {
      builder.overrideProvider(TraccarPositionsSql).useValue({
        // The real table's filter: by servertime, the clock the cursor moves in.
        positions: async (_id: number, from: Date, to: Date) =>
          fx.positions.filter((p) => {
            const t = new Date(p.serverTime as string).getTime();
            return t >= from.getTime() && t <= to.getTime();
          }),
        describe: () => 'stub tc_positions by serverTime',
        warnIfMissing: () => undefined,
        onApplicationShutdown: async () => undefined,
      });
    });
    const summary = await h.replay.run({ to: new Date(fx.committedAt.getTime() + 60_000) });
    expect(summary.read).toBe(RECORDS);
    expect(summary.stored).toBe(RECORDS);
    expect(await h.rows()).toBe(RECORDS);
    expect(await h.receipts()).toBe(RECORDS);
    // A ten-day-old fix never moves the live marker, which is already at a newer instant.
    const vehicle = await h.prisma.vehicle.findUnique({ where: { id: h.vehicleId } });
    expect(vehicle?.lastPositionAt?.getTime()).toBe(fx.committedAt.getTime() - 500);
    // And a second pass stores nothing: the receipts say it is already there.
    const again = await h.replay.run({ to: new Date(fx.committedAt.getTime() + 60_000) });
    expect(again.stored).toBe(0);
    expect(await h.rows()).toBe(RECORDS);
    await h.stop();
    clearEnv();
  });
});

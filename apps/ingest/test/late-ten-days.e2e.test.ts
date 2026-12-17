import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { AppModule } from '../src/app.module';
import { ForwardIngest } from '../src/forward/forward-ingest.service';
import { ReplayService } from '../src/forward/replay.service';
import { TraccarClient } from '../src/forward/traccar-client';
import { ForwardRecord, toForwardRecord } from '../src/forward/traccar-payload';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

/**
 * A device that reports ten days late, in the four shapes that decide whether anything is lost:
 * the forwarder delivered it and the replay finds it again; the forwarder failed and only the replay
 * has it; the recovery process stopped half way; and the same record arrives on both paths at once.
 *
 * The retention is set to ten days on purpose: inside the recoverable window a ten-day-late record is
 * recoverable, and outside it Traccar no longer has it to recover. What is tested here is the first.
 */
const IMEI = '869400000000001';
const TRACCAR_ID = 950;
const RECORDS = 20;
const DAY_MS = 24 * 3_600_000;

run('a device reporting ten days late', () => {
  const prisma: PrismaClient = createTestPrisma();
  let app: INestApplicationContext;
  let replay: ReplayService;
  let forward: ForwardIngest;
  let deviceId: string;
  let vehicleId: string;
  /** The ten days of records, as Traccar would return them. */
  const positions: Array<Record<string, unknown>> = [];
  /** Once this many records have been served, the client fails, as a dying Traccar would. */
  let failAfter = 0;
  let served = 0;

  const at = (i: number): Date => new Date(Date.now() - 10 * DAY_MS + i * 12 * 3_600_000);

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_READER = 'api';
    process.env.LINKING_ENABLED = '0';
    process.env.TRACCAR_TOKEN = 'late-ten-days-token';
    process.env.REPLAY_INTERVAL_SECONDS = '3600';
    process.env.REPLAY_CHUNK_MINUTES = '1440';
    process.env.REPLAY_OVERLAP_MINUTES = '5';
    // Ten days of recoverable history, so the late upload is inside the window.
    process.env.REPLAY_RETENTION_HOURS = '264';
    // The sweep is exercised by receipt-sweep.e2e.test.ts; here it would mask the replay's own work.
    process.env.REPLAY_SWEEP_ENABLED = '0';
    process.env.LINK_INTERVAL_SECONDS = '3600';

    for (let i = 0; i < RECORDS; i++) {
      const when = at(i);
      positions.push({
        id: 500 + i,
        deviceId: TRACCAR_ID,
        protocol: 'gt06',
        serverTime: when.toISOString(),
        deviceTime: when.toISOString(),
        fixTime: when.toISOString(),
        valid: true,
        latitude: 24.7 + i / 10_000,
        longitude: 46.6 + i / 10_000,
        altitude: 10,
        speed: 40,
        course: 90,
        attributes: { sat: 9 },
      });
    }

    await prisma.device.deleteMany({ where: { imei: IMEI } });
    const vehicle = await prisma.vehicle.create({ data: { name: 'Late ten days truck' } });
    vehicleId = vehicle.id;
    const device = await prisma.device.create({
      data: { imei: IMEI, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06', traccarDeviceId: TRACCAR_ID },
    });
    deviceId = device.id;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarClient)
      .useValue({
        // Traccar's real `/api/positions` filters on `fixTime`, not `serverTime` (PositionUtil in
        // 6.18.1). The fixture's three times are equal, so this stub's window is the same either way;
        // it is written against fixTime so the fake cannot hide a reader that reads the wrong clock.
        positions: async (_id: number, from: Date, to: Date) => {
          const window = positions.filter((p) => {
            const t = new Date(p.fixTime as string).getTime();
            return t >= from.getTime() && t <= to.getTime();
          });
          served += window.length;
          if (failAfter > 0 && served > failAfter) throw new Error('Traccar timed out mid-recovery');
          return window;
        },
        createDevice: async () => null,
      })
      .compile();
    app = await moduleRef.init();
    replay = app.get(ReplayService);
    forward = app.get(ForwardIngest);
  });

  afterAll(async () => {
    await app?.close();
    // Suites share one process: the settings this one changed would otherwise be inherited by the
    // next suite, which is a real way for a passing suite to fail one it never touched.
    for (const key of [
      'REPLAY_ENABLED', 'REPLAY_READER', 'LINKING_ENABLED', 'TRACCAR_TOKEN', 'REPLAY_RETENTION_HOURS',
      'REPLAY_CHUNK_MINUTES', 'REPLAY_OVERLAP_MINUTES', 'REPLAY_SWEEP_ENABLED',
      'REPLAY_INTERVAL_SECONDS', 'LINK_INTERVAL_SECONDS',
    ]) delete process.env[key];
    await prisma.position.deleteMany({ where: { deviceId } });
    await prisma.traccarReceipt.deleteMany({ where: { deviceId } });
    await prisma.deviceReplayState.deleteMany({ where: { deviceId } });
    await prisma.replayRejection.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Late ten days truck' } });
    await prisma.$disconnect();
  });

  const rows = () => prisma.position.count({ where: { deviceId } });
  const receipts = () => prisma.traccarReceipt.count({ where: { deviceId } });
  const clear = async () => {
    await prisma.position.deleteMany({ where: { deviceId } });
    await prisma.traccarReceipt.deleteMany({ where: { deviceId } });
    await prisma.deviceReplayState.deleteMany({ where: { deviceId } });
    await prisma.replayRejection.deleteMany({ where: { deviceId } });
    failAfter = 0;
    served = 0;
  };
  /** The same records as the forward path would hand over: no Traccar position id, so no receipt. */
  const forwarded = (): ForwardRecord[] =>
    positions.map((p) => {
      const record = toForwardRecord(p as never, undefined, IMEI);
      if (typeof record === 'string') throw new Error(record);
      return { ...record, traccarPositionId: null };
    });

  it('forward delivered, then replay: nothing duplicated, and every row proved', async () => {
    await clear();
    const first = await forward.ingest(forwarded());
    expect(first.stored).toBe(RECORDS);
    expect(await rows()).toBe(RECORDS);
    expect(await receipts()).toBe(0); // the forward path carries no Traccar id, so it proves nothing

    const summary = await replay.run({ to: new Date() });
    expect(summary.stored).toBe(0);
    expect(summary.duplicate).toBe(RECORDS);
    expect(await rows()).toBe(RECORDS);
    // The replay's copy carries Traccar's id, so the duplicates it found are now proved.
    expect(await receipts()).toBe(RECORDS);
  });

  it('forward failed, then replay: everything recovered from Traccar', async () => {
    await clear();
    expect(await rows()).toBe(0);
    const summary = await replay.run({ to: new Date() });
    expect(summary.stored).toBe(RECORDS);
    expect(await rows()).toBe(RECORDS);
    expect(await receipts()).toBe(RECORDS);
  });

  it('recovery was interrupted mid-way, then resumed: no loss and no duplicate', async () => {
    await clear();
    // The read dies after five records, which is what a Traccar restart or a killed process looks
    // like from here: the chunks already committed keep their rows and their progress.
    failAfter = 5;
    const first = await replay.run({ to: new Date() });
    const afterFirst = await rows();
    expect(afterFirst).toBeGreaterThan(0);
    expect(afterFirst).toBeLessThan(RECORDS);
    expect(first.failed).toBeGreaterThanOrEqual(1);

    // The next run starts again from the device's own checkpoint and finishes the job.
    failAfter = 0;
    served = 0;
    const second = await replay.run({ to: new Date() });
    expect(await rows()).toBe(RECORDS);
    expect(afterFirst + second.stored).toBe(RECORDS);
    // Nothing was counted twice: every stored record is one row, and every row has its receipt.
    expect(await receipts()).toBe(RECORDS);
  });

  it('the same record arrives on both paths at once: one row, one receipt', async () => {
    await clear();
    const [forwardedOutcome, replaySummary] = await Promise.all([
      forward.ingest(forwarded()),
      replay.run({ to: new Date() }),
    ]);
    expect(await rows()).toBe(RECORDS);
    expect(forwardedOutcome.stored + replaySummary.stored).toBe(RECORDS);
    expect(await receipts()).toBe(RECORDS);
    // And the device's state says it has been read: the cursor is where the last record was.
    const state = await prisma.deviceReplayState.findUnique({ where: { deviceId } });
    expect(state?.cursorServerTime).not.toBeNull();
  });
});

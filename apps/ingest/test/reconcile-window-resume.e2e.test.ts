import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { PrismaClient, createPrisma } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { ReplayService } from '../src/forward/replay.service';
import { TraccarPositionsSql } from '../src/forward/traccar-positions-sql';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '869500000000001';
const TRACCAR_ID = 952;
const PAGE_ROWS = 5;
const CAP_PAGES = 200; // MAX_SWEEP_PAGES
const RECORDS = 1_200; // 240 pages: more than one pass may read
const HOUR_MS = 3_600_000;

/**
 * A reconciliation window longer than the page cap still has to be reachable.
 *
 * The sweep stops a walk at MAX_SWEEP_PAGES pages so one device cannot hold the pass. The recent
 * window resumes from its stored position, and the reconciliation window has to do the same: a chunk
 * with more rows than the cap can read in one pass must continue where it stopped, or every pass
 * re-reads its first pages forever and the rows behind them are never reached.
 *
 * The fixture puts the rows far behind the sweep's short lookback, so only the reconciliation window
 * sees them, and counts pages at PAGE_ROWS rows each: the first pass can reach CAP_PAGES * PAGE_ROWS
 * rows at most.
 */
run('reconciliation window resumes past the page cap', () => {
  const prisma: PrismaClient = createPrisma();
  let app: INestApplicationContext;
  let replay: ReplayService;
  let deviceId: string;

  /** A table reader stub: ordered by id, paged exactly like the SQL reader. */
  class FakePositions {
    readonly paginates = true;
    rows: Array<Record<string, unknown>> = [];
    /** The `after` id of every query, so the test can show the second pass did not start over. */
    afterIds: Array<number | null> = [];

    async positions(
      _deviceId: number,
      from: Date,
      to: Date,
      opts: { limit?: number; after?: { serverTime: Date; id: number } } = {},
    ): Promise<Array<Record<string, unknown>>> {
      this.afterIds.push(opts.after ? opts.after.id : null);
      const inWindow = this.rows.filter((r) => {
        const at = new Date(r.serverTime as string).getTime();
        return at >= from.getTime() && at <= to.getTime() && (!opts.after || (r.id as number) > opts.after.id);
      });
      return inWindow.slice(0, opts.limit ?? inWindow.length);
    }
  }

  const positions = new FakePositions();
  const now = new Date();

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_READER = 'sql';
    process.env.TRACCAR_REPLAY_DB_URL = 'postgresql://unused:unused@127.0.0.1:1/unused';
    process.env.LINKING_ENABLED = '0';
    process.env.TRACCAR_TOKEN = 'reconcile-test-token';
    process.env.REPLAY_INTERVAL_SECONDS = '3600';
    process.env.REPLAY_CHUNK_MINUTES = '1440';
    process.env.REPLAY_RETENTION_HOURS = '168';
    process.env.REPLAY_SWEEP_LOOKBACK_MINUTES = '60';
    process.env.REPLAY_RECONCILE_HOURS = '24';
    process.env.REPLAY_RECONCILE_INTERVAL_SECONDS = '0';
    process.env.REPLAY_SWEEP_GRACE_SECONDS = '0';
    process.env.REPLAY_PAGE_SIZE = String(PAGE_ROWS);
    process.env.REPLAY_SWEEP_MAX_PER_DEVICE = '1000000'; // the page cap is the limiter here
    process.env.LINK_INTERVAL_SECONDS = '3600';

    await prisma.device.deleteMany({ where: { imei: IMEI } });
    const vehicle = await prisma.vehicle.create({ data: { name: 'Reconcile truck' } });
    const device = await prisma.device.create({
      data: { imei: IMEI, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06', traccarDeviceId: TRACCAR_ID },
    });
    deviceId = device.id;

    // The cursor is current, so the rows below are behind it: only reconciliation reaches them.
    await prisma.deviceReplayState.create({
      data: { deviceId, cursorServerTime: now, cursorPositionId: BigInt(1), lastTo: now },
    });

    positions.rows = Array.from({ length: RECORDS }, (_, i) => {
      const at = new Date(now.getTime() - 12 * HOUR_MS + i * 1_000);
      return {
        id: 9_000 + i,
        deviceId: TRACCAR_ID,
        protocol: 'gt06',
        serverTime: at.toISOString(),
        deviceTime: at.toISOString(),
        fixTime: at.toISOString(),
        valid: true,
        latitude: 24.7 + i / 100_000,
        longitude: 46.6,
        altitude: 10,
        speed: 10,
        course: 90,
        attributes: { sat: 9 },
      };
    });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarPositionsSql)
      .useValue(positions)
      .compile();
    app = await moduleRef.init();
    replay = app.get(ReplayService);
  });

  afterAll(async () => {
    await app?.close();
    await prisma.position.deleteMany({ where: { deviceId } });
    await prisma.traccarReceipt.deleteMany({ where: { deviceId } });
    await prisma.deviceSweepState.deleteMany({ where: { deviceId } });
    await prisma.deviceReplayState.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Reconcile truck' } });
    await prisma.$disconnect();
  });

  it('stops at the page cap on the first pass and keeps its point', async () => {
    const first = await replay.sweepReceipts(new Date(now.getTime() + 1_000));
    expect(first.capReached).toBeGreaterThan(0);
    expect(first.receiptsWritten).toBe(CAP_PAGES * PAGE_ROWS);

    const state = await prisma.deviceSweepState.findUnique({
      where: { deviceId_window: { deviceId, window: 'reconcile' } },
    });
    expect(state?.afterPositionId?.toString()).toBe(String(9_000 + CAP_PAGES * PAGE_ROWS - 1));
    expect(state?.completedAt).toBeNull();
  }, 120_000);

  it('continues from the stored point instead of reading the first pages again', async () => {
    positions.afterIds = [];
    const second = await replay.sweepReceipts(new Date(now.getTime() + 2_000));

    // The walk resumed at the stored id: no query started from the window's first row.
    expect(positions.afterIds[0]).toBe(9_000 + CAP_PAGES * PAGE_ROWS - 1);
    expect(second.receiptsWritten).toBe(RECORDS - CAP_PAGES * PAGE_ROWS);

    const receipts = await prisma.traccarReceipt.count({ where: { deviceId } });
    expect(receipts).toBe(RECORDS);
  }, 120_000);

  it('clears the point once the walk finishes, so the next cadence re-reads the whole window', async () => {
    const state = await prisma.deviceSweepState.findUnique({
      where: { deviceId_window: { deviceId, window: 'reconcile' } },
    });
    expect(state?.afterPositionId).toBeNull();
    expect(state?.completedAt).not.toBeNull();
  });

  it('finds a row that arrives behind the point after the walk finished', async () => {
    // A row committed late, with a serverTime inside the window the finished walk had already passed.
    const lateId = 8_000;
    positions.rows = [
      ...positions.rows,
      {
        id: lateId,
        deviceId: TRACCAR_ID,
        protocol: 'gt06',
        serverTime: new Date(now.getTime() - 12 * HOUR_MS - 60_000).toISOString(),
        deviceTime: new Date(now.getTime() - 12 * HOUR_MS - 60_000).toISOString(),
        fixTime: new Date(now.getTime() - 12 * HOUR_MS - 60_000).toISOString(),
        valid: true,
        latitude: 24.6,
        longitude: 46.6,
        altitude: 10,
        speed: 10,
        course: 90,
        attributes: { sat: 9 },
      },
    ];

    const pass = await replay.sweepReceipts(new Date(now.getTime() + 3_000));
    expect(pass.receiptsWritten).toBe(1);
    const receipt = await prisma.traccarReceipt.findUnique({
      where: { deviceId_traccarPositionId: { deviceId, traccarPositionId: BigInt(lateId) } },
    });
    expect(receipt).not.toBeNull();
  }, 120_000);
});

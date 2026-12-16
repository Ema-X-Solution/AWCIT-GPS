import { PrismaClient, createPrisma } from '@awcit/db';
import { ReplayService } from '../src/forward/replay.service';
import { TraccarPositionsSql } from '../src/forward/traccar-positions-sql';
import { ForwardIngest } from '../src/forward/forward-ingest.service';
import { DeviceRepo } from '../src/persistence/device-repo.service';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '869500000000001';
const TRACCAR_ID = 952;
const PAGE_ROWS = 5;
const CAP_PAGES = 200; // MAX_SWEEP_PAGES in replay.service.ts
const FIRST_PAGE_ROWS = CAP_PAGES * PAGE_ROWS; // what one pass may read
const RECORDS = FIRST_PAGE_ROWS + PAGE_ROWS; // one page more than the cap can read
const HOUR_MS = 3_600_000;

/**
 * A reconciliation window longer than the page cap still has to be reachable.
 *
 * The sweep stops a walk at MAX_SWEEP_PAGES pages so one device cannot hold the pass. The recent
 * window resumes from its stored position, and the reconciliation window has to do the same: a chunk
 * with more rows than the cap can read in one pass must continue where it stopped, or every pass
 * re-reads its first pages forever and the rows behind them are never reached.
 *
 * The service is built directly, with a stub reader and a stub ingest that writes the receipts a
 * real submit would write. That keeps the test about the walk and the stored point: no Nest context,
 * no timers, no HTTP client, no pool for the reader, so the process exits when the suite ends.
 */
run('reconciliation window resumes past the page cap', () => {
  const prisma: PrismaClient = createPrisma();
  let service: ReplayService;
  let deviceId: string;

  /** A table reader stub: ordered by id, paged exactly like the SQL reader. */
  class FakePositions {
    readonly paginates = true;
    rows: Array<Record<string, unknown>> = [];
    /** Every query, with the `after` it asked from: the reconcile window and the recent one differ. */
    calls: Array<{ after: number | null; from: Date }> = [];

    /** The queries that walked the reconciliation window (the recent window starts much later). */
    reconcileCalls(): Array<{ after: number | null; from: Date }> {
      const cutoff = now.getTime() - 2 * HOUR_MS;
      return this.calls.filter((c) => c.from.getTime() <= cutoff);
    }

    async positions(
      _deviceId: number,
      from: Date,
      to: Date,
      opts: { limit?: number; after?: { serverTime: Date; id: number } } = {},
    ): Promise<Array<Record<string, unknown>>> {
      this.calls.push({ after: opts.after ? opts.after.id : null, from });
      const inWindow = this.rows.filter((r) => {
        const at = new Date(r.serverTime as string).getTime();
        return at >= from.getTime() && at <= to.getTime() && (!opts.after || (r.id as number) > opts.after.id);
      });
      return inWindow.slice(0, opts.limit ?? inWindow.length);
    }
  }

  /** The submit step: writes the receipt a stored record would carry, and counts it. */
  const ingest = {
    async ingest(records: Array<{ traccarPositionId?: number; fixtime?: Date }>): Promise<{
      stored: number;
      duplicate: number;
      receipts: number;
    }> {
      const ids = records.map((r) => Number(r.traccarPositionId)).filter((id) => Number.isFinite(id) && id > 0);
      if (ids.length > 0) {
        await prisma.traccarReceipt.createMany({
          data: ids.map((id) => ({ deviceId, traccarPositionId: BigInt(id), fixtime: new Date() })),
          skipDuplicates: true,
        });
      }
      return { stored: ids.length, duplicate: 0, receipts: ids.length };
    },
  } as unknown as ForwardIngest;

  const positions = new FakePositions();
  const now = new Date();

  const row = (id: number, at: Date) => ({
    id,
    deviceId: TRACCAR_ID,
    protocol: 'gt06',
    serverTime: at.toISOString(),
    deviceTime: at.toISOString(),
    fixTime: at.toISOString(),
    valid: true,
    latitude: 24.7 + (id % 1000) / 100_000,
    longitude: 46.6,
    altitude: 10,
    speed: 10,
    course: 90,
    attributes: { sat: 9 },
  });

  beforeAll(async () => {
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_READER = 'sql';
    process.env.TRACCAR_TOKEN = 'reconcile-test-token';
    process.env.REPLAY_CHUNK_MINUTES = '1440';
    process.env.REPLAY_RETENTION_HOURS = '168';
    process.env.REPLAY_SWEEP_LOOKBACK_MINUTES = '60';
    process.env.REPLAY_RECONCILE_HOURS = '24';
    process.env.REPLAY_RECONCILE_INTERVAL_SECONDS = '0';
    process.env.REPLAY_SWEEP_GRACE_SECONDS = '0';
    process.env.REPLAY_PAGE_SIZE = String(PAGE_ROWS);
    process.env.REPLAY_SWEEP_MAX_PER_DEVICE = '1000000'; // the page cap is the limiter here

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

    positions.rows = Array.from({ length: RECORDS }, (_, i) =>
      row(9_000 + i, new Date(now.getTime() - 12 * HOUR_MS + i * 1_000)),
    );

    const devices = {
      listForReplay: async () => [{ id: deviceId, imei: IMEI, traccarDeviceId: TRACCAR_ID }],
    } as unknown as DeviceRepo;

    service = new ReplayService(ingest, {} as never, positions as unknown as TraccarPositionsSql, devices, prisma as never);
  });

  afterAll(async () => {
    await prisma.traccarReceipt.deleteMany({ where: { deviceId } });
    await prisma.deviceSweepState.deleteMany({ where: { deviceId } });
    await prisma.deviceReplayState.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Reconcile truck' } });
    await prisma.$disconnect();
  });

  it('stops at the page cap on the first pass and keeps its point', async () => {
    positions.calls = [];
    const first = await service.sweepReceipts(new Date(now.getTime() + 1_000));

    expect(first.capReached).toBeGreaterThan(0);
    expect(first.receiptsWritten).toBe(FIRST_PAGE_ROWS);
    // The walk really ran through the stub, page by page, and stopped at the cap.
    expect(positions.reconcileCalls().length).toBe(CAP_PAGES);

    const state = await prisma.deviceSweepState.findUnique({
      where: { deviceId_window: { deviceId, window: 'reconcile' } },
    });
    expect(state?.afterPositionId?.toString()).toBe(String(9_000 + FIRST_PAGE_ROWS - 1));
    expect(state?.completedAt).toBeNull();
  }, 120_000);

  it('continues from the stored point instead of reading the first pages again', async () => {
    positions.calls = [];
    const second = await service.sweepReceipts(new Date(now.getTime() + 2_000));

    // The walk resumed at the stored id: its first query did not start from the window's first row.
    const resumed = positions.reconcileCalls();
    expect(resumed.length).toBeGreaterThan(0);
    expect(resumed[0].after).toBe(9_000 + FIRST_PAGE_ROWS - 1);
    expect(second.receiptsWritten).toBe(RECORDS - FIRST_PAGE_ROWS);

    const receipts = await prisma.traccarReceipt.count({ where: { deviceId } });
    expect(receipts).toBe(RECORDS);
  }, 120_000);

  it('clears the point once the walk finishes, so the next cadence re-reads the whole window', async () => {
    const state = await prisma.deviceSweepState.findUnique({
      where: { deviceId_window: { deviceId, window: 'reconcile' } },
    });
    expect(state?.afterPositionId).toBeNull();
    expect(state?.completedAt).not.toBeNull();
  }, 120_000);

  it('finds a row that arrives behind the point after the walk finished', async () => {
    // A row committed late, ordered before every row the finished walk had already read.
    const lateId = 8_000;
    positions.rows = [row(lateId, new Date(now.getTime() - 12 * HOUR_MS - 60_000)), ...positions.rows];
    positions.calls = [];

    const pass = await service.sweepReceipts(new Date(now.getTime() + 3_000));
    expect(pass.receiptsWritten).toBe(1);
    const receipt = await prisma.traccarReceipt.findUnique({
      where: { deviceId_traccarPositionId: { deviceId, traccarPositionId: BigInt(lateId) } },
    });
    expect(receipt).not.toBeNull();
  }, 120_000);
});

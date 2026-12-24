import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { ReplayService } from '../src/forward/replay.service';
import { TraccarPositionsSql } from '../src/forward/traccar-positions-sql';
import { ForwardIngest } from '../src/forward/forward-ingest.service';
import { DeviceRepo } from '../src/persistence/device-repo.service';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '869500000000002';
const TRACCAR_ID = 953;
const PAGE_ROWS = 2;
const HOUR_MS = 3_600_000;

/**
 * A protocol switched off during a sweep is a deferral, not a finished window.
 *
 * The sweep reads Traccar's history and writes a receipt for every row it stores. When the operator
 * switches the protocol off, the rows cannot be stored - the pipeline refuses them - and the walk has
 * to stop where it is: no point, no receipt, no completion, and no "the window is clean" over rows it
 * never stored. The pass after the protocol comes back has to pick the same rows up, store them once,
 * and only then finish the window.
 *
 * The four cases are the two windows (recent, reconciliation) times the two ways the switch is seen:
 * before a page is read, and inside the write of a page whose check had already passed.
 */
run('a sweep over a suspended protocol is deferred, not completed', () => {
  const prisma: PrismaClient = createTestPrisma();
  let deviceId: string;
  let now = new Date();
  /** The operator's switch, as the ingest process would read it. */
  let switchedOff = false;
  /** Set to make the pipeline itself refuse the page, the way a flip mid-write does. */
  let suspendOnWrite = false;

  /** A table reader stub: ordered by id, paged exactly like the SQL reader. */
  class FakePositions {
    readonly paginates = true;
    rows: Array<Record<string, unknown>> = [];
    calls: Array<{ after: number | null; from: Date }> = [];
    /** Runs after each query: the test uses it to switch the protocol off mid-walk. */
    onRead: ((call: { from: Date; returned: number }) => void) | null = null;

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
      const page = inWindow.slice(0, opts.limit ?? inWindow.length);
      this.onRead?.({ from, returned: page.length });
      return page;
    }
  }

  const positions = new FakePositions();

  /** The submit step: writes the receipt a stored record carries, or refuses the page when off. */
  const ingest = {
    async ingest(records: Array<{ traccarPositionId?: number }>): Promise<Record<string, unknown>> {
      const ids = records.map((r) => Number(r.traccarPositionId)).filter((id) => Number.isFinite(id) && id > 0);
      if (suspendOnWrite) {
        return {
          received: ids.length,
          stored: 0,
          duplicate: 0,
          receipts: 0,
          rejected: [{ identifier: IMEI, reason: 'protocol-suspended', records: ids.length }],
          traccarIdChanged: 0,
          protocolMismatch: 0,
          protocolUnknown: 0,
        };
      }
      if (ids.length > 0) {
        await prisma.traccarReceipt.createMany({
          data: ids.map((id) => ({ deviceId, traccarPositionId: BigInt(id), fixtime: new Date() })),
          skipDuplicates: true,
        });
      }
      return {
        received: ids.length,
        stored: ids.length,
        duplicate: 0,
        receipts: ids.length,
        rejected: [],
        traccarIdChanged: 0,
        protocolMismatch: 0,
        protocolUnknown: 0,
      };
    },
  } as unknown as ForwardIngest;

  const protocols = {
    isActive: async () => ({ active: !switchedOff, reason: switchedOff ? 'switched off by the operator' : null }),
  };

  const devices = {
    listForReplay: async () => [{ id: deviceId, imei: IMEI, traccarDeviceId: TRACCAR_ID, protocol: 'gt06' }],
  } as unknown as DeviceRepo;

  /** A new service over the same stubs: a restart, with nothing carried in memory. */
  const serviceWith = (): ReplayService =>
    new ReplayService(
      ingest,
      {} as never,
      positions as unknown as TraccarPositionsSql,
      devices,
      prisma as never,
      protocols as never,
      { save: async () => ({ stored: 0, duplicate: 0, unknown: 0 }) } as never,
    );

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

  const sweepState = (window: 'recent' | 'reconcile') =>
    prisma.deviceSweepState.findUnique({ where: { deviceId_window: { deviceId, window } } });

  const receipts = () => prisma.traccarReceipt.count({ where: { deviceId } });

  beforeAll(async () => {
    now = new Date();
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_READER = 'sql';
    process.env.TRACCAR_TOKEN = 'deferral-test-token';
    process.env.REPLAY_CHUNK_MINUTES = '1440';
    process.env.REPLAY_RETENTION_HOURS = '168';
    process.env.REPLAY_SWEEP_LOOKBACK_MINUTES = '60';
    process.env.REPLAY_RECONCILE_HOURS = '24';
    process.env.REPLAY_RECONCILE_INTERVAL_SECONDS = '0';
    process.env.REPLAY_SWEEP_GRACE_SECONDS = '0';
    process.env.REPLAY_PAGE_SIZE = String(PAGE_ROWS);
    process.env.REPLAY_SWEEP_MAX_PER_DEVICE = '1000000';

    await prisma.traccarReceipt.deleteMany({ where: { device: { imei: IMEI } } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    const vehicle = await prisma.vehicle.create({ data: { name: 'Deferral truck' } });
    const device = await prisma.device.create({
      data: { imei: IMEI, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06', traccarDeviceId: TRACCAR_ID },
    });
    deviceId = device.id;

    // A cursor 2 hours old: the recent window is the hour and a half behind it, and the rows below
    // sit inside it with no receipt, which is exactly what the sweep exists to find.
    await prisma.deviceReplayState.create({
      data: { deviceId, cursorServerTime: new Date(now.getTime() - 2 * HOUR_MS), cursorPositionId: BigInt(1), lastTo: now },
    });
    positions.rows = [
      row(9_301, new Date(now.getTime() - 90 * 60_000)),
      row(9_302, new Date(now.getTime() - 89 * 60_000)),
      row(9_303, new Date(now.getTime() - 88 * 60_000)),
      row(9_304, new Date(now.getTime() - 87 * 60_000)),
    ];
  });

  afterAll(async () => {
    await prisma.traccarReceipt.deleteMany({ where: { deviceId } });
    await prisma.deviceSweepState.deleteMany({ where: { deviceId } });
    await prisma.deviceReplayState.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Deferral truck' } });
    await prisma.$disconnect();
  });

  it('stops the recent window when the switch is off before the second page, and keeps no completion', async () => {
    switchedOff = false;
    suspendOnWrite = false;
    positions.calls = [];
    // The operator switches the protocol off while the first page is being read.
    positions.onRead = ({ returned }) => {
      if (returned > 0) switchedOff = true;
    };

    const pass = await serviceWith().sweepReceipts(new Date(now.getTime() + 1_000));

    expect(pass.deferred).toBe(1);
    // Only the page read before the switch was stored: the walk stopped instead of carrying on.
    expect(pass.stored).toBe(PAGE_ROWS);
    expect(pass.receiptsWritten).toBe(PAGE_ROWS);
    expect(await receipts()).toBe(PAGE_ROWS);

    // The point is the last row actually stored, never one past a row that was not.
    const state = await sweepState('recent');
    expect(state?.afterPositionId?.toString()).toBe('9302');
    // And the window is not complete: no completion over rows that were deferred.
    expect(state?.completedAt).toBeNull();

    positions.onRead = null;
  });

  it('finishes the same window after a restart and the protocol coming back, storing each row once', async () => {
    switchedOff = false;
    suspendOnWrite = false;

    // A new instance: nothing from the deferred pass is held in memory.
    const pass = await serviceWith().sweepReceipts(new Date(now.getTime() + 2_000));

    expect(pass.deferred).toBe(0);
    expect(pass.stored).toBe(2);
    expect(pass.receiptsWritten).toBe(2);
    // Each row once: the second read of the page the deferred pass stored writes no second receipt.
    expect(await receipts()).toBe(4);

    const state = await sweepState('recent');
    expect(state?.completedAt).not.toBeNull();
    expect(state?.afterPositionId).toBeNull();
  });

  it('treats a page the pipeline refused for a suspended protocol as deferred, not as stored', async () => {
    // Four new rows in the same window, and the switch flips between the check and the write.
    positions.rows = [
      ...positions.rows,
      row(9_305, new Date(now.getTime() - 86 * 60_000)),
      row(9_306, new Date(now.getTime() - 85 * 60_000)),
      row(9_307, new Date(now.getTime() - 84 * 60_000)),
      row(9_308, new Date(now.getTime() - 83 * 60_000)),
    ];
    switchedOff = false;
    suspendOnWrite = true;
    const before = await sweepState('recent');

    const pass = await serviceWith().sweepReceipts(new Date(now.getTime() + 3_000));

    expect(pass.deferred).toBe(1);
    expect(pass.deferredRecords).toBe(PAGE_ROWS);
    expect(pass.stored).toBe(0);
    expect(pass.receiptsWritten).toBe(0);
    // The refusal is not written down as a rejection a person would read as "these rows are bad".
    expect(pass.rejected).toBe(0);
    expect(await receipts()).toBe(4);

    const after = await sweepState('recent');
    // The point is the last row that was stored, and it is not past the rows that were not: 9305 and
    // 9306 are still ahead of it, so the next pass reads them again.
    expect(after?.afterPositionId?.toString()).toBe('9304');
    // The window is open again - it has rows left to store - and it is not marked complete.
    expect(after?.completedAt).toBeNull();
    expect(before?.completedAt).not.toBeNull();

    suspendOnWrite = false;
    const resumed = await serviceWith().sweepReceipts(new Date(now.getTime() + 4_000));
    expect(resumed.deferred).toBe(0);
    expect(resumed.stored).toBe(4);
    expect(await receipts()).toBe(8);
  });

  it('stops the reconciliation window when the switch is off, and walks it after reactivation', async () => {
    // Rows far behind the cursor: only the reconciliation window reaches them.
    positions.rows = [
      ...positions.rows,
      row(9_401, new Date(now.getTime() - 20 * HOUR_MS)),
      row(9_402, new Date(now.getTime() - 20 * HOUR_MS + 60_000)),
      row(9_403, new Date(now.getTime() - 20 * HOUR_MS + 120_000)),
    ];
    switchedOff = false;
    suspendOnWrite = false;
    // Off once the reconciliation window has been opened: the recent window is done, the walk is not.
    // The reconciliation window starts 24 hours back; the recent one starts 3 hours back.
    const reconcileCutoff = now.getTime() - 4 * HOUR_MS;
    positions.onRead = ({ from, returned }) => {
      if (returned > 0 && from.getTime() <= reconcileCutoff) switchedOff = true;
    };

    const pass = await serviceWith().sweepReceipts(new Date(now.getTime() + 5_000));

    expect(pass.deferred).toBe(1);
    // The one page read before the switch was stored; the row behind it was not, and the window is not
    // complete: the completion belongs to the whole walk, and the walk stopped.
    expect(pass.stored).toBe(2);
    expect(await receipts()).toBe(10);
    const state = await sweepState('reconcile');
    expect(state?.afterPositionId?.toString()).toBe('9402');
    expect(state?.completedAt).toBeNull();

    positions.onRead = null;
    switchedOff = false;
    const resumed = await serviceWith().sweepReceipts(new Date(now.getTime() + 6_000));

    expect(resumed.deferred).toBe(0);
    // The row the deferred walk never reached, stored once, and then the window finishes.
    expect(resumed.stored).toBe(1);
    expect(await receipts()).toBe(11);
    const finished = await sweepState('reconcile');
    expect(finished?.completedAt).not.toBeNull();
    expect(finished?.afterPositionId).toBeNull();
  }, 60_000);
});

import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { createPrisma, PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { ReplayService, backfillExitCode } from '../src/forward/replay.service';
import { parseWindowBound } from '../src/forward/window-bound';
import { TraccarClient } from '../src/forward/traccar-client';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const LONG = '860000000000931';
const MIXED = '860000000000934';
const TX = '860000000000935';
const MIXED_ID = 604;
const BROKEN = '860000000000936';
const BROKEN_ID = 606;
const TX_ID = 605;
const FUTURE = '860000000000932';
const TWIN = '860000000000933';

const LONG_ID = 601;
const FUTURE_ID = 602;
const TWIN_ID = 603;

function position(deviceId: number, ts: Date, lat = 24.7139022) {
  return {
    id: deviceId * 1000 + ts.getUTCMinutes(),
    attributes: { sat: 9, ignition: true, power: 12.4, battery: 4.1, io113: 85, motion: true },
    deviceId,
    protocol: 'telnet',
    deviceTime: ts.toISOString(),
    fixTime: ts.toISOString(),
    serverTime: ts.toISOString(),
    valid: true,
    latitude: lat,
    longitude: 46.6756658,
    altitude: 10,
    speed: 32.39742,
    course: 48,
  };
}

/**
 * What an outage longer than the lookback does to the replay.
 *
 * The old shape started every run one lookback back and advanced a cursor to "now", so a twelve-hour
 * outage recovered the last hour and silently dropped eleven. Now recovery walks the device's own
 * window in bounded chunks: every hour of the outage is read, and the device's progress ends at the
 * end of it.
 */
run('recovering an outage longer than one lookback', () => {
  const prisma: PrismaClient = createPrisma();
  let app: INestApplicationContext;
  let replay: ReplayService;
  const windows: Array<{ deviceId: number; from: Date; to: Date }> = [];

  const state = (imei: string) => prisma.deviceReplayState.findFirst({ where: { device: { imei } } });

  /** One position in the middle of whatever window it is asked for: a chunk that read something. */
  const fakeClient = {
    positions: async (deviceId: number, from: Date, to: Date) => {
      windows.push({ deviceId, from, to });
      if (deviceId !== LONG_ID && deviceId !== TWIN_ID) return [];
      return [position(deviceId, new Date(from.getTime() + (to.getTime() - from.getTime()) / 2))];
    },
    createDevice: async () => null,
  };

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.FORWARD_SECRET = 'outage-test-secret';
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_READER = 'api';
    // This suite asserts the shape of the recovery reads: every window is one bounded chunk and the
    // last one ends where the outage ends. The receipt sweep makes one wider read behind the cursor on
    // purpose, so it is off here and covered by receipt-sweep.e2e.test.ts instead.
    process.env.REPLAY_SWEEP_ENABLED = '0';
    process.env.TRACCAR_TOKEN = 'outage-test-token';
    process.env.REPLAY_INTERVAL_SECONDS = '3600';
    process.env.LINK_INTERVAL_SECONDS = '3600';
    process.env.REPLAY_CHUNK_MINUTES = '60';
    process.env.REPLAY_RETENTION_HOURS = '168';
    process.env.REPLAY_OVERLAP_MINUTES = '5';

    await prisma.device.deleteMany({ where: { imei: { in: [LONG, FUTURE, TWIN, MIXED, TX, BROKEN] } } });
    // One vehicle per device: a vehicle carries one device at a time (migration 0038).
    const fleet = await Promise.all(
      ['Outage truck 1', 'Outage truck 2', 'Outage truck 3', 'Outage truck 4', 'Outage truck 5', 'Outage truck 6'].map((name) =>
        prisma.vehicle.create({ data: { name } }),
      ),
    );
    await prisma.device.create({ data: { imei: LONG, vehicleId: fleet[0].id, route: 'gateway', traccarDeviceId: LONG_ID } });
    await prisma.device.create({ data: { imei: FUTURE, vehicleId: fleet[1].id, route: 'gateway', traccarDeviceId: FUTURE_ID } });
    await prisma.device.create({ data: { imei: TWIN, vehicleId: fleet[2].id, route: 'gateway', traccarDeviceId: TWIN_ID } });
    await prisma.device.create({ data: { imei: MIXED, vehicleId: fleet[3].id, route: 'gateway', traccarDeviceId: MIXED_ID } });
    await prisma.device.create({ data: { imei: TX, vehicleId: fleet[4].id, route: 'gateway', traccarDeviceId: TX_ID } });
    await prisma.device.create({ data: { imei: BROKEN, vehicleId: fleet[5].id, route: 'gateway', traccarDeviceId: BROKEN_ID } });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarClient)
      .useValue(fakeClient)
      .compile();
    app = await moduleRef.init();
    replay = app.get(ReplayService);
  });

  afterAll(async () => {
    await app?.close();
    await prisma.device.deleteMany({ where: { imei: { in: [LONG, FUTURE, TWIN, MIXED, TX, BROKEN] } } });
    await prisma.vehicle.deleteMany({ where: { name: { startsWith: 'Outage truck' } } });
    await prisma.$disconnect();
  });

  const outage = async (hours: number) => {
    const to = new Date();
    const from = new Date(to.getTime() - hours * 3_600_000);
    await prisma.deviceReplayState.upsert({
      where: { deviceId: (await prisma.device.findUniqueOrThrow({ where: { imei: LONG } })).id },
      create: { deviceId: (await prisma.device.findUniqueOrThrow({ where: { imei: LONG } })).id, lastTo: from },
      // An outage means this device has not been read since `from`, so the cursor has to go back with
      // it: the cursor is the resume point now, and a cursor left at a later instant would make the
      // run read only what came after it.
      update: { lastTo: from, cursorServerTime: null, cursorPositionId: null, pendingSince: null, lastError: null },
    });
    windows.length = 0;
    const summary = await replay.run({ to });
    const longWindows = windows.filter((w) => w.deviceId === LONG_ID);
    return { summary, longWindows, to };
  };

  it('recovers a three-hour outage completely, in hourly chunks', async () => {
    const { summary, longWindows, to } = await outage(3);
    expect(longWindows.length).toBeGreaterThanOrEqual(3);
    // Every chunk is bounded, and the last one ends where the outage ends.
    for (const w of longWindows) {
      expect(w.to.getTime() - w.from.getTime()).toBeLessThanOrEqual(3_600_000);
    }
    expect(longWindows[longWindows.length - 1].to.toISOString()).toBe(to.toISOString());
    expect(summary.unaccounted).toBe(0);
    expect((await state(LONG))?.lastTo?.toISOString()).toBe(to.toISOString());
  });

  it('recovers a twelve-hour outage completely, not just the last hour', async () => {
    const { longWindows, to } = await outage(12);
    // Twelve hours at one chunk per hour: the old lookback shape would have read one.
    expect(longWindows.length).toBeGreaterThanOrEqual(12);
    const covered = longWindows.reduce((ms, w) => ms + (w.to.getTime() - w.from.getTime()), 0);
    expect(covered).toBeGreaterThanOrEqual(12 * 3_600_000 - 300_000);
    expect(longWindows[longWindows.length - 1].to.toISOString()).toBe(to.toISOString());
    const positions = await prisma.position.count({ where: { deviceId: (await prisma.device.findUniqueOrThrow({ where: { imei: LONG } })).id } });
    expect(positions).toBeGreaterThanOrEqual(12);
  });

  it('records a record the pipeline refuses instead of walking past it silently', async () => {
    // A record dated in the future is refused by the record guard: permanent, and written down with
    // its reason before the device's progress moves past the window.
    const device = await prisma.device.findUniqueOrThrow({ where: { imei: FUTURE } });
    const to = new Date();
    const from = new Date(to.getTime() - 2 * 3_600_000);
    await prisma.deviceReplayState.upsert({
      where: { deviceId: device.id },
      create: { deviceId: device.id, lastTo: from },
      update: { lastTo: from, pendingSince: null, lastError: null },
    });
    const client = app.get(TraccarClient) as unknown as { positions: typeof fakeClient.positions };
    const original = client.positions;
    client.positions = async (deviceId: number, windowFrom: Date, windowTo: Date) => {
      if (deviceId !== FUTURE_ID) return original(deviceId, windowFrom, windowTo);
      // Three days ahead: refused, and never storable.
      return [position(FUTURE_ID, new Date(Date.now() + 3 * 86_400_000))];
    };
    try {
      const summary = await replay.run({ to });
      expect(summary.rejected).toBeGreaterThanOrEqual(1);
      const rejection = await prisma.replayRejection.findFirst({ where: { deviceId: device.id } });
      expect(rejection?.reason).toBe('invalid');
      expect(rejection?.records).toBeGreaterThanOrEqual(1);
      // Accounted for, so the device is not stuck on that window forever.
      expect((await state(FUTURE))?.lastTo?.toISOString()).toBe(to.toISOString());
    } finally {
      client.positions = original;
    }
  });

  it('inserts nothing new when the same recovery runs twice', async () => {
    const device = await prisma.device.findUniqueOrThrow({ where: { imei: TWIN } });
    const to = new Date();
    const from = new Date(to.getTime() - 2 * 3_600_000);
    const first = await replay.run({ from, to });
    const before = await prisma.position.count({ where: { deviceId: device.id } });
    const second = await replay.run({ from, to });
    const after = await prisma.position.count({ where: { deviceId: device.id } });
    expect(after).toBe(before);
    expect(second.stored).toBe(0);
    expect(second.duplicate).toBeGreaterThanOrEqual(first.stored);
  });

  it('balances a mixed batch record by record: stored, invalid and unreadable all accounted for', async () => {
    // One storable record, two refused for being dated in the future, one that cannot be read into a
    // record at all. Each has to be counted on its own side of the equation.
    const device = await prisma.device.findUniqueOrThrow({ where: { imei: MIXED } });
    // Untyped on purpose: one of these positions is deliberately malformed.
    const client = app.get(TraccarClient) as unknown as { positions: (...args: any[]) => Promise<any[]> };
    const original = client.positions;
    const good = new Date(Date.now() - 60_000);
    client.positions = async (deviceId: number, windowFrom: Date, windowTo: Date) => {
      if (deviceId !== MIXED_ID) return original(deviceId, windowFrom, windowTo);
      const future = new Date(Date.now() + 3 * 86_400_000);
      return [
        position(MIXED_ID, good),
        position(MIXED_ID, future),
        position(MIXED_ID, new Date(future.getTime() + 1000)),
        // No coordinates: nothing can be built from it.
        { ...position(MIXED_ID, new Date(good.getTime() + 1000)), latitude: undefined, longitude: undefined },
      ];
    };
    try {
      const to = new Date();
      const from = new Date(to.getTime() - 2 * 3_600_000);
      // advanceCursor: this run is the one that records the outcome of the window it read.
      const summary = await replay.run({ from, to, advanceCursor: true });
      expect(summary.unaccounted).toBe(0);
      expect(summary.rejected).toBeGreaterThanOrEqual(2);
      expect(summary.unreadable).toBeGreaterThanOrEqual(1);
      const rejections = await prisma.replayRejection.findMany({ where: { deviceId: device.id } });
      const invalid = rejections.find((r) => r.reason === 'invalid');
      expect(invalid?.records).toBeGreaterThanOrEqual(2);
      expect((await state(MIXED))?.lastTo?.toISOString()).toBe(to.toISOString());
    } finally {
      client.positions = original;
    }
  });

  it('does not move progress when writing the rejection record fails', async () => {
    // The progress row and the rejection rows are one transaction. With the rejection table taken
    // away, the write must fail whole: the device's progress may not move on its own.
    const device = await prisma.device.findUniqueOrThrow({ where: { imei: TX } });
    const to = new Date();
    const from = new Date(to.getTime() - 2 * 3_600_000);
    await prisma.deviceReplayState.upsert({
      where: { deviceId: device.id },
      create: { deviceId: device.id, lastTo: from },
      update: { lastTo: from, pendingSince: null, lastError: null },
    });
    const client = app.get(TraccarClient) as unknown as { positions: (...args: any[]) => Promise<any[]> };
    const original = client.positions;
    client.positions = async (deviceId: number, windowFrom: Date, windowTo: Date) => {
      if (deviceId !== TX_ID) return original(deviceId, windowFrom, windowTo);
      return [position(TX_ID, new Date(Date.now() + 3 * 86_400_000))];
    };
    await prisma.$executeRawUnsafe('ALTER TABLE replay_rejections RENAME TO replay_rejections_hidden');
    try {
      // The device fails rather than the whole run, and its checkpoint stays where it was: the
      // refused records and the checkpoint are one transaction, so neither lands without the other.
      const summary = await replay.run({ from, to, advanceCursor: true });
      expect(summary.failed).toBeGreaterThanOrEqual(1);
      expect(summary.unaccounted).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE replay_rejections_hidden RENAME TO replay_rejections');
      client.positions = original;
    }
    const after = await prisma.deviceReplayState.findUnique({ where: { deviceId: device.id } });
    expect(after?.lastTo?.toISOString()).toBe(from.toISOString());
  });

  it('reports a budget stop as pending work, never as a complete fleet', async () => {
    process.env.REPLAY_MAX_POSITIONS = '2';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarClient)
      .useValue({
        // Every device returns a record, so the budget is spent device by device.
        positions: async (deviceId: number, windowFrom: Date) => [position(deviceId, new Date(windowFrom.getTime() + 60_000))],
        createDevice: async () => null,
      })
      .compile();
    const tight = await moduleRef.init();
    try {
      const summary = await tight.get(ReplayService).run({ to: new Date() });
      expect(summary.budgetExhausted).toBe(true);
      expect(summary.completed).toBeLessThan(summary.eligible);
      expect(summary.pending).toBeGreaterThan(0);
      // The numbers have to add up, or a caller cannot tell a partial run from a finished one.
      expect(summary.completed + summary.pending).toBe(summary.eligible);
    } finally {
      await tight.close();
      delete process.env.REPLAY_MAX_POSITIONS;
    }
  });

  it('resumes a backfill where it stopped instead of re-reading the same devices', async () => {
    // The bug this covers: with an explicit window and no backfill progress of its own, every pass
    // started the same devices again and the ones behind them never moved.
    const to = new Date();
    const from = new Date(to.getTime() - 6 * 3_600_000);
    const ids = (
      await prisma.device.findMany({ where: { imei: { in: [LONG, TWIN, MIXED, FUTURE, TX] } }, select: { id: true } })
    ).map((d) => d.id);
    const before = await prisma.deviceReplayState.findMany({ where: { deviceId: { in: ids } } });
    const lastToBefore = new Map(before.map((r) => [r.deviceId, r.lastTo?.toISOString() ?? null]));
    await prisma.deviceReplayState.updateMany({
      where: { deviceId: { in: ids } },
      data: { backfillFrom: null, backfillTo: null },
    });

    process.env.REPLAY_MAX_POSITIONS = '2';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarClient)
      .useValue({
        positions: async (deviceId: number, windowFrom: Date) => [position(deviceId, new Date(windowFrom.getTime() + 60_000))],
        createDevice: async () => null,
      })
      .compile();
    const tight = await moduleRef.init();
    try {
      const service = tight.get(ReplayService);
      const first = await service.run({ from, to, progress: 'backfill', advanceCursor: true });
      expect(first.budgetExhausted).toBe(true);
      expect(first.pending).toBeGreaterThan(0);

      // The budget belongs to the process that ran it, so the follow-up pass is a fresh process
      // reading the progress the first one left in the database.
      delete process.env.REPLAY_MAX_POSITIONS;
      const second = await app.get(ReplayService).run({ from, to, progress: 'backfill', advanceCursor: true });
      // Everything finished on the second pass, and the devices the first pass completed were not
      // read again: the pass completed the rest without re-reading what was done.
      expect(second.pending).toBe(0);
      expect(second.completed).toBe(second.eligible);
      const progressed = await prisma.deviceReplayState.findMany({ where: { deviceId: { in: ids } } });
      for (const row of progressed) {
        // Every device carries backfill progress for this window...
        expect(row.backfillTo).not.toBeNull();
        expect(row.backfillTo!.getTime()).toBeGreaterThanOrEqual(from.getTime());
        // ...and the steady-state cursor is exactly where it was before the backfill ran.
        expect(row.lastTo?.toISOString() ?? null).toBe(lastToBefore.get(row.deviceId) ?? null);
      }
    } finally {
      await tight.close();
      delete process.env.REPLAY_MAX_POSITIONS;
    }
  });

  it('fails the run when a device has no Traccar id, even if every other device finished', () => {
    // A clean exit means the whole fleet was recovered; an unresolved mapping means it was not.
    expect(backfillExitCode({ pending: 0, unmappedDevices: 0 })).toBe(0);
    expect(backfillExitCode({ pending: 0, unmappedDevices: 1 })).toBe(3);
    expect(backfillExitCode({ pending: 1, unmappedDevices: 1 })).toBe(2);
  });

  it('reads a different window when one is asked for, instead of reporting success with no reads', async () => {
    const device = await prisma.device.findUniqueOrThrow({ where: { imei: TWIN } });
    await prisma.deviceReplayState.updateMany({
      where: { deviceId: device.id },
      data: { backfillFrom: null, backfillTo: null },
    });
    const newer = new Date();
    const newerFrom = new Date(newer.getTime() - 3_600_000);
    const olderTo = new Date(newer.getTime() - 3 * 3_600_000);
    const olderFrom = new Date(olderTo.getTime() - 3 * 3_600_000);

    const first = await replay.run({ from: newerFrom, to: newer, progress: 'backfill', advanceCursor: true });
    expect(first.read).toBeGreaterThan(0);

    const second = await replay.run({ from: olderFrom, to: olderTo, progress: 'backfill', advanceCursor: true });
    expect(second.read).toBeGreaterThan(0);
    expect(second.stored).toBeGreaterThan(0);
    expect(second.pending).toBe(0);
    const after = await prisma.deviceReplayState.findUnique({ where: { deviceId: device.id } });
    expect(after?.backfillFrom?.toISOString()).toBe(olderFrom.toISOString());
    expect(after?.backfillTo?.toISOString()).toBe(olderTo.toISOString());
  });

  it('keeps a failed backfill device out of the steady-state cursor', async () => {
    const device = await prisma.device.findUniqueOrThrow({ where: { imei: BROKEN } });
    const to = new Date();
    const from = new Date(to.getTime() - 2 * 3_600_000);
    await prisma.deviceReplayState.upsert({
      where: { deviceId: device.id },
      create: { deviceId: device.id, lastTo: null },
      update: { lastTo: null, pendingSince: null, lastError: null, backfillFrom: null, backfillTo: null },
    });
    const client = app.get(TraccarClient) as unknown as { positions: (...args: any[]) => Promise<any[]> };
    const original = client.positions;
    client.positions = async (deviceId: number, windowFrom: Date, windowTo: Date) => {
      if (deviceId === BROKEN_ID) throw new Error('Traccar timed out');
      return original(deviceId, windowFrom, windowTo);
    };
    try {
      const summary = await replay.run({ from, to, progress: 'backfill', advanceCursor: true });
      expect(summary.failed).toBeGreaterThanOrEqual(1);
    } finally {
      client.positions = original;
    }
    const after = await prisma.deviceReplayState.findUnique({ where: { deviceId: device.id } });
    expect(after?.pendingSince).toBeNull();
    expect(after?.lastTo).toBeNull();
    expect(after?.backfillFrom?.toISOString()).toBe(from.toISOString());
  });

  it('does not report success when a window switch fails before anything is read', async () => {
    const device = await prisma.device.findUniqueOrThrow({ where: { imei: TWIN } });
    await prisma.deviceReplayState.updateMany({
      where: { deviceId: device.id },
      data: { backfillFrom: null, backfillTo: null },
    });
    const to = new Date();
    const newerFrom = new Date(to.getTime() - 3_600_000);
    const olderTo = new Date(to.getTime() - 4 * 3_600_000);
    const olderFrom = new Date(olderTo.getTime() - 3 * 3_600_000);

    await replay.run({ from: newerFrom, to, progress: 'backfill', advanceCursor: true });

    const client = app.get(TraccarClient) as unknown as { positions: (...args: any[]) => Promise<any[]> };
    const original = client.positions;
    let fail = true;
    client.positions = async (deviceId: number, windowFrom: Date, windowTo: Date) => {
      if (deviceId === TWIN_ID && fail) {
        fail = false;
        throw new Error('Traccar refused the first request of the new window');
      }
      return original(deviceId, windowFrom, windowTo);
    };
    try {
      const failed = await replay.run({ from: olderFrom, to: olderTo, progress: 'backfill', advanceCursor: true });
      expect(failed.failed).toBeGreaterThanOrEqual(1);

      const recovered = await replay.run({ from: olderFrom, to: olderTo, progress: 'backfill', advanceCursor: true });
      expect(recovered.read).toBeGreaterThan(0);
      const after = await prisma.deviceReplayState.findUnique({ where: { deviceId: device.id } });
      expect(after?.backfillFrom?.toISOString()).toBe(olderFrom.toISOString());
      expect(after?.backfillTo?.toISOString()).toBe(olderTo.toISOString());
    } finally {
      client.positions = original;
    }
  });

  it('counts attempted devices across passes, not the first pass only', async () => {
    const to = new Date();
    const from = new Date(to.getTime() - 3 * 3_600_000);
    await prisma.deviceReplayState.updateMany({
      where: { device: { imei: { in: [LONG, TWIN, MIXED, FUTURE, TX, BROKEN] } } },
      data: { backfillFrom: null, backfillTo: null },
    });
    process.env.REPLAY_MAX_POSITIONS = '1';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarClient)
      .useValue({
        positions: async (deviceId: number, windowFrom: Date) => [position(deviceId, new Date(windowFrom.getTime() + 60_000))],
        createDevice: async () => null,
      })
      .compile();
    const tight = await moduleRef.init();
    try {
      const { replayAll } = await import('../src/forward/backfill');
      const totals = await replayAll(tight.get(ReplayService), from, to);
      expect(totals.passes).toBeGreaterThan(1);
      expect(totals.attempted).toBe(totals.eligible);
      expect(totals.attempted).toBeGreaterThan(1);
    } finally {
      await tight.close();
      delete process.env.REPLAY_MAX_POSITIONS;
    }
  });

  it('refuses a window bound with no zone', () => {
    expect(() => parseWindowBound('2026-12-15T10:00:00', '--from')).toThrow(/explicit zone/);
    expect(parseWindowBound('2026-12-15T10:00:00Z', '--from').toISOString()).toBe('2026-12-15T10:00:00.000Z');
    expect(parseWindowBound('2026-12-15T13:00:00+03:00', '--from').toISOString()).toBe('2026-12-15T10:00:00.000Z');
  });
});

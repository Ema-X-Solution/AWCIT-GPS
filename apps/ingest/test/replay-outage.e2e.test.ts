import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { createPrisma, PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { ReplayService } from '../src/forward/replay.service';
import { TraccarClient } from '../src/forward/traccar-client';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const LONG = '860000000000931';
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
    process.env.TRACCAR_TOKEN = 'outage-test-token';
    process.env.REPLAY_INTERVAL_SECONDS = '3600';
    process.env.LINK_INTERVAL_SECONDS = '3600';
    process.env.REPLAY_CHUNK_MINUTES = '60';
    process.env.REPLAY_RETENTION_HOURS = '168';
    process.env.REPLAY_OVERLAP_MINUTES = '5';

    await prisma.device.deleteMany({ where: { imei: { in: [LONG, FUTURE, TWIN] } } });
    const vehicle = await prisma.vehicle.create({ data: { name: 'Outage truck' } });
    await prisma.device.create({ data: { imei: LONG, vehicleId: vehicle.id, traccarDeviceId: LONG_ID } });
    await prisma.device.create({ data: { imei: FUTURE, vehicleId: vehicle.id, traccarDeviceId: FUTURE_ID } });
    await prisma.device.create({ data: { imei: TWIN, vehicleId: vehicle.id, traccarDeviceId: TWIN_ID } });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarClient)
      .useValue(fakeClient)
      .compile();
    app = await moduleRef.init();
    replay = app.get(ReplayService);
  });

  afterAll(async () => {
    await app?.close();
    await prisma.device.deleteMany({ where: { imei: { in: [LONG, FUTURE, TWIN] } } });
    await prisma.vehicle.deleteMany({ where: { name: 'Outage truck' } });
    await prisma.$disconnect();
  });

  const outage = async (hours: number) => {
    const to = new Date();
    const from = new Date(to.getTime() - hours * 3_600_000);
    await prisma.deviceReplayState.upsert({
      where: { deviceId: (await prisma.device.findUniqueOrThrow({ where: { imei: LONG } })).id },
      create: { deviceId: (await prisma.device.findUniqueOrThrow({ where: { imei: LONG } })).id, lastTo: from },
      update: { lastTo: from, pendingSince: null, lastError: null },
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
});

import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { createPrisma, PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { ReplayService } from '../src/forward/replay.service';
import { TraccarClient } from '../src/forward/traccar-client';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const READY_A = '860000000000921';
const READY_B = '860000000000922';
const BROKEN = '860000000000923';
const UNMAPPED = '860000000000924';

const A_ID = 501;
const B_ID = 502;
const BROKEN_ID = 503;

/** One position in the shape Traccar's own storage hands back. */
function position(deviceId: number, ts: Date, lat = 24.7139022) {
  return {
    id: deviceId * 1000,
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
 * Recovery progress is per device: one device that cannot be read must not hold the rest back, and a
 * device with no Traccar id must keep its own window open instead of being skipped silently.
 */
run('per-device replay progress', () => {
  const prisma: PrismaClient = createPrisma();
  let app: INestApplicationContext;
  let replay: ReplayService;
  const calls: Array<{ deviceId: number; from: Date; to: Date }> = [];
  let broken = true;

  const windowStart = new Date(Date.now() - 6 * 60 * 60_000);
  const windowEnd = new Date(Date.now() - 5 * 60 * 60_000);

  const state = (imei: string) =>
    prisma.deviceReplayState.findFirst({ where: { device: { imei } } });

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.FORWARD_SECRET = 'replay-test-secret';
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_READER = 'api';
    process.env.TRACCAR_TOKEN = 'replay-test-token';
    process.env.REPLAY_INTERVAL_SECONDS = '3600';
    process.env.REPLAY_CHUNK_MINUTES = '60';
    process.env.REPLAY_RETENTION_HOURS = '168';
    process.env.REPLAY_OVERLAP_MINUTES = '5';
    process.env.LINK_INTERVAL_SECONDS = '3600';

    await prisma.device.deleteMany({ where: { imei: { in: [READY_A, READY_B, BROKEN, UNMAPPED] } } });
    // One vehicle per device: a vehicle carries one device at a time (migration 0038).
    const [vehicle, vehicleB, vehicleBroken, vehicleUnmapped] = await Promise.all(
      ['Replay truck', 'Replay truck 2', 'Replay truck 3', 'Replay truck 4'].map((name) => prisma.vehicle.create({ data: { name } })),
    );
    await prisma.device.create({ data: { imei: READY_A, vehicleId: vehicle.id, route: 'gateway', traccarDeviceId: A_ID } });
    await prisma.device.create({ data: { imei: READY_B, vehicleId: vehicleB.id, route: 'gateway', traccarDeviceId: B_ID } });
    await prisma.device.create({ data: { imei: BROKEN, vehicleId: vehicleBroken.id, route: 'gateway', traccarDeviceId: BROKEN_ID } });
    // Registered, but Traccar has no id for it yet: the outage-registration case.
    await prisma.device.create({ data: { imei: UNMAPPED, vehicleId: vehicleUnmapped.id, route: 'gateway' } });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarClient)
      .useValue({
        positions: async (deviceId: number, from: Date, to: Date) => {
          calls.push({ deviceId, from, to });
          if (deviceId === BROKEN_ID && broken) throw new Error('Traccar timed out');
          return [position(deviceId, new Date(windowStart.getTime() + 60_000))];
        },
        createDevice: async () => null,
      })
      .compile();
    app = await moduleRef.init();
    replay = app.get(ReplayService);
  });

  afterAll(async () => {
    await app?.close();
    await prisma.device.deleteMany({ where: { imei: { in: [READY_A, READY_B, BROKEN, UNMAPPED] } } });
    await prisma.vehicle.deleteMany({ where: { name: { startsWith: 'Replay truck' } } });
    await prisma.$disconnect();
  });

  it('recovers what Traccar holds over an explicit window and saves each device its own progress', async () => {
    const summary = await replay.run({ from: windowStart, to: windowEnd, advanceCursor: true });
    // Other suites share this database, so the fleet totals are a lower bound; the per-device state
    // below is what this test is actually about.
    expect(summary.eligible).toBeGreaterThanOrEqual(3);
    expect(summary.unmappedDevices).toBeGreaterThanOrEqual(1);
    expect(summary.stored).toBeGreaterThanOrEqual(2);
    expect(summary.failed).toBeGreaterThanOrEqual(1);
    expect(summary.unaccounted).toBe(0);

    expect((await state(READY_A))?.lastTo?.toISOString()).toBe(windowEnd.toISOString());
    expect((await state(READY_B))?.lastTo?.toISOString()).toBe(windowEnd.toISOString());

    // The device that failed keeps its window open, with the reason, and no progress.
    const brokenState = await state(BROKEN);
    expect(brokenState?.lastTo).toBeNull();
    expect(brokenState?.pendingSince).not.toBeNull();
    expect(brokenState?.lastError).toContain('timed out');

    // The unmapped device is waiting for recovery, not skipped.
    const unmappedState = await state(UNMAPPED);
    expect(unmappedState?.pendingSince).not.toBeNull();
    expect(unmappedState?.lastError).toContain('no Traccar device id');
  });

  it('continues each device from its own progress, and retries only the one that failed', async () => {
    calls.length = 0;
    broken = false;
    const to = new Date(windowEnd.getTime() + 60_000);
    await replay.run({ to });

    // The first window asked of each device: the device that failed resumes there, not at the end.
    const byDevice = new Map<number, { deviceId: number; from: Date; to: Date }>();
    for (const call of calls) if (!byDevice.has(call.deviceId)) byDevice.set(call.deviceId, call);
    // A and B move on from where they stopped, not from the beginning of the outage.
    expect(byDevice.get(A_ID)?.from.getTime()).toBeGreaterThan(windowStart.getTime());
    expect(byDevice.get(B_ID)?.from.getTime()).toBeGreaterThan(windowStart.getTime());
    // The failed device restarts from the start of the window it missed, not from the moment the
    // failure was noticed, so nothing is walked past.
    expect(byDevice.get(BROKEN_ID)?.from.toISOString()).toBe(windowStart.toISOString());
    // The unmapped device is still not asked about: it has no id to ask with.
    expect(byDevice.has(UNMAPPED as unknown as number)).toBe(false);

    expect((await state(BROKEN))?.pendingSince).toBeNull();
    expect((await state(BROKEN))?.lastTo?.toISOString()).toBe(to.toISOString());
  });

  it('leaves the stored progress alone when the window is given explicitly', async () => {
    const before = (await state(READY_A))?.lastTo?.toISOString();
    await replay.run({ from: windowStart, to: windowEnd });
    expect((await state(READY_A))?.lastTo?.toISOString()).toBe(before);
  });

  it('stores nothing twice when the same window is replayed again', async () => {
    const ids = (
      await prisma.device.findMany({ where: { imei: { in: [READY_A, READY_B, BROKEN] } }, select: { id: true } })
    ).map((d) => d.id);
    const before = await prisma.position.count({ where: { deviceId: { in: ids } } });
    const summary = await replay.run({ from: windowStart, to: windowEnd });
    const after = await prisma.position.count({ where: { deviceId: { in: ids } } });
    expect(after).toBe(before);
    expect(summary.duplicate).toBeGreaterThanOrEqual(3);
  });
});

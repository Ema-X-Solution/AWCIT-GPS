import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { createPrisma, PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { ReplayService } from '../src/forward/replay.service';
import { TraccarClient } from '../src/forward/traccar-client';
import { IngestRecord, PositionWriter } from '../src/persistence/position-writer.service';
import { KnownDevice } from '../src/persistence/device-repo.service';
import { forwardConfig } from '../src/forward/forward.config';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

/**
 * Where a position came from, measured on PostgreSQL through the two paths that actually write it:
 * the live connection's writer call (`PositionWriter.save`, which is what the device socket and the
 * forwarder both make) and the replay job (`ReplayService.run`, reading Traccar's stored positions).
 *
 * Nothing here inserts `record_source` by hand. A test that writes the column itself proves the column
 * can be written; the question is whether the code that stores a position fills it in, and a default
 * would answer that question with `live` for every row ever replayed.
 *
 * The same record - one device, one fix time, one position, one attribute map - is sent down each path,
 * so the fingerprint the two paths compute is the same and the conflict rule is what decides the row.
 */

const IMEIS = {
  replayOnly: '860000000001001',
  liveOldFix: '860000000001002',
  replayThenLive: '860000000001003',
  liveThenReplay: '860000000001004',
  concurrent: '860000000001005',
};

const TRACCAR_IDS: Record<string, number> = {
  replayOnly: 9101,
  liveOldFix: 9102,
  replayThenLive: 9103,
  liveThenReplay: 9104,
  concurrent: 9105,
};

/** Traccar reports speed in knots; both paths convert it the same way (`KNOTS_TO_KMH`). */
const SPEED_KNOTS = 32.39742;
const SPEED_KMH = SPEED_KNOTS * 1.852;
const LAT = 31.2;
const LON = 29.9;
const ALTITUDE = 10;
const COURSE = 48;
const ATTRIBUTES = { sat: 9, ignition: true, power: 12.4, battery: 4.1, io113: 85, motion: true };
/**
 * The same record as the device socket describes it.
 *
 * The two paths name the supply, the back-up cell and the battery level differently - Traccar's volts
 * arrive as `power` and are stored as millivolts under `externalVoltageMv` - and the identity is built
 * from the stored names. These are the values the forward path derives from the attributes above, so
 * both paths hash one record the same way.
 */
const LIVE_ATTRIBUTES = {
  sat: 9,
  ignition: true,
  motion: true,
  externalVoltageMv: 12_400,
  batteryVoltageMv: 4_100,
  batteryLevelPct: 85,
};

/** One position in the shape Traccar's own storage hands back. */
const traccarPosition = (traccarDeviceId: number, ts: Date) => ({
  id: traccarDeviceId * 1000 + (Math.floor(ts.getTime() / 1000) % 1000),
  attributes: { ...ATTRIBUTES },
  deviceId: traccarDeviceId,
  protocol: 'teltonika',
  deviceTime: ts.toISOString(),
  fixTime: ts.toISOString(),
  serverTime: ts.toISOString(),
  valid: true,
  latitude: LAT,
  longitude: LON,
  altitude: ALTITUDE,
  speed: SPEED_KNOTS,
  course: COURSE,
});

/** The same record as the device socket hands to the writer. */
const liveRecord = (ts: Date): IngestRecord => ({
  timestamp: ts,
  latitude: LAT,
  longitude: LON,
  altitude: ALTITUDE,
  heading: COURSE,
  satellites: 9,
  speedKmh: SPEED_KMH,
  gpsValid: true,
  attributes: { ...LIVE_ATTRIBUTES },
});

run('where a position came from', () => {
  const prisma: PrismaClient = createPrisma();
  let app: INestApplicationContext;
  let replay: ReplayService;
  let writer: PositionWriter;

  /**
   * What Traccar holds for the next replay pass. Set per case so one device's history is recovered
   * without dragging the other cases' devices into the same window.
   */
  let plan: { traccarDeviceId: number; ts: Date } | null = null;

  const deviceId = new Map<string, string>();
  /** The Traccar id each test device answers to, by IMEI. */
  const traccarId = new Map<string, number>();

  const known = async (imei: string): Promise<KnownDevice> => {
    const d = await prisma.device.findUniqueOrThrow({ where: { imei } });
    return {
      id: d.id,
      imei: d.imei,
      vehicleId: d.vehicleId,
      enabled: d.enabled,
      route: d.route,
      protocol: d.protocol,
      traccarDeviceId: d.traccarDeviceId,
      traccarUniqueId: d.traccarUniqueId,
    };
  };

  const rows = (imei: string) =>
    prisma.position.findMany({
      where: { deviceId: deviceId.get(imei) },
      orderBy: { ts: 'asc' },
      select: {
        ts: true,
        receivedAt: true,
        liveReceivedAt: true,
        recordSource: true,
        gpsValid: true,
        traccarPositionId: true,
        fingerprint: true,
        lat: true,
        lon: true,
      },
    });

  const receipts = (imei: string) => prisma.traccarReceipt.count({ where: { deviceId: deviceId.get(imei) } });

  /**
   * Runs the replay job over a window that covers the planned fix, exactly as the periodic job does.
   *
   * `advanceCursor: false`: this suite reads its own five devices, and it must not move another suite's
   * cursor - the suites share one database.
   */
  const replayFix = async (imei: string, ts: Date) => {
    const id = traccarId.get(imei);
    if (id === undefined) throw new Error(`no Traccar id for ${imei}`);
    plan = { traccarDeviceId: id, ts };
    try {
      return await replay.run({
        from: new Date(ts.getTime() - 60_000),
        to: new Date(ts.getTime() + 60_000),
        advanceCursor: false,
      });
    } finally {
      plan = null;
    }
  };

  /**
   * Waits until a pass is really running.
   *
   * The service refuses a pass while another one is in flight, and returns an empty summary when it
   * does. That is the right behaviour for a job on a timer; for a test it means a pass that looks like
   * "stored nothing" when it never read anything. Nothing is planned for this call, so it stores nothing.
   */
  const waitForReplay = async () => {
    for (let attempt = 0; attempt < 20; attempt++) {
      const probe = await replay.run({
        from: new Date(Date.now() - 3_600_000),
        to: new Date(Date.now() - 300_000),
        advanceCursor: false,
      });
      if (probe.eligible > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  };

  const liveSave = (imei: string, ts: Date) =>
    known(imei).then((device) => writer.save(device, [liveRecord(ts)]));

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.FORWARD_SECRET = 'origin-test-secret';
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_READER = 'api';
    process.env.TRACCAR_TOKEN = 'origin-test-token';
    process.env.REPLAY_INTERVAL_SECONDS = '3600';
    process.env.REPLAY_CHUNK_MINUTES = '60';
    process.env.REPLAY_RETENTION_HOURS = '168';
    process.env.REPLAY_OVERLAP_MINUTES = '5';
    process.env.LINK_INTERVAL_SECONDS = '3600';

    const imeis = Object.values(IMEIS);
    await prisma.device.deleteMany({ where: { imei: { in: imeis } } });
    await prisma.vehicle.deleteMany({ where: { name: { startsWith: 'Origin truck' } } });

    // One vehicle per device: a vehicle carries one device at a time (migration 0038).
    for (const [name, imei] of Object.entries(IMEIS)) {
      const vehicle = await prisma.vehicle.create({ data: { name: `Origin truck ${imei.slice(-4)}` } });
      const device = await prisma.device.create({
        data: { imei, vehicleId: vehicle.id, route: 'gateway', protocol: 'teltonika', traccarDeviceId: TRACCAR_IDS[name] },
      });
      deviceId.set(imei, device.id);
      traccarId.set(imei, TRACCAR_IDS[name]);
    }

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarClient)
      .useValue({
        // Traccar's own storage, as the replay reader asks for it: only the planned device's fix, and
        // only when the window really covers it.
        positions: async (traccarDeviceId: number, from: Date, to: Date) => {
          if (!plan || plan.traccarDeviceId !== traccarDeviceId) return [];
          if (plan.ts < from || plan.ts > to) return [];
          return [traccarPosition(traccarDeviceId, plan.ts)];
        },
        createDevice: async () => null,
      })
      .compile();
    app = await moduleRef.init();
    replay = app.get(ReplayService);
    writer = app.get(PositionWriter);
    await waitForReplay();
  });

  afterAll(async () => {
    await app?.close();
    const imeis = Object.values(IMEIS);
    const ids = [...deviceId.values()];
    await prisma.position.deleteMany({ where: { deviceId: { in: ids } } });
    await prisma.traccarReceipt.deleteMany({ where: { deviceId: { in: ids } } });
    await prisma.deviceReplayState.deleteMany({ where: { deviceId: { in: ids } } }).catch(() => undefined);
    await prisma.device.deleteMany({ where: { imei: { in: imeis } } });
    await prisma.vehicle.deleteMany({ where: { name: { startsWith: 'Origin truck' } } });
    await prisma.$disconnect();
  });

  it('stores a replayed position as replay, and leaves the device with no live contact', async () => {
    // The case no gap between the times can catch: replay of a fix two minutes old.
    const ts = new Date(Date.now() - 120_000);
    const summary = await replayFix(IMEIS.replayOnly, ts);
    // The whole summary and the settings it ran under: a pass that stored nothing has to say why.
    const config = forwardConfig();
    if (summary.stored !== 1) {
      throw new Error(
        `replay stored nothing: ${JSON.stringify({ enabled: config.replay.enabled, reader: config.replay.reader, token: config.replay.token !== '', summary })}`,
      );
    }

    const stored = await rows(IMEIS.replayOnly);
    expect(stored).toHaveLength(1);
    expect(stored[0].recordSource).toBe('replay');
    expect(stored[0].liveReceivedAt).toBeNull();
    // It is a real position with a real fix; only its origin says the device never called.
    expect(stored[0].gpsValid).toBe(true);
    expect(stored[0].ts.toISOString()).toBe(ts.toISOString());
    expect(stored[0].traccarPositionId).not.toBeNull();
    // The row itself is recent, so `received_at` alone would have looked exactly like a live contact.
    expect(Date.now() - stored[0].receivedAt.getTime()).toBeLessThan(120_000);

    expect(await receipts(IMEIS.replayOnly)).toBe(1);

    // Activation, as the API computes it: no live record means no live contact, however fresh the fix.
    expect(stored.filter((r) => r.gpsValid && r.liveReceivedAt !== null)).toHaveLength(0);
    expect(stored.some((r) => r.gpsValid)).toBe(true);
    // Replay does not make an offline device look seen.
    expect((await prisma.device.findUniqueOrThrow({ where: { id: deviceId.get(IMEIS.replayOnly) } })).lastSeenAt).toBeNull();
  });

  it('stores a live connection carrying an hour-old fix as live, and completes the activation on it', async () => {
    // The other side: a device that just connected and uploaded a fix it took an hour ago.
    const ts = new Date(Date.now() - 3_600_000);
    const saved = await liveSave(IMEIS.liveOldFix, ts);
    expect(saved.inserted).toBe(1);

    const stored = await rows(IMEIS.liveOldFix);
    expect(stored).toHaveLength(1);
    expect(stored[0].recordSource).toBe('live');
    expect(stored[0].liveReceivedAt).not.toBeNull();
    expect(Date.now() - stored[0].liveReceivedAt!.getTime()).toBeLessThan(60_000);
    // The device's own time is untouched: it is the fix time, not the connection time.
    expect(stored[0].ts.toISOString()).toBe(ts.toISOString());
    // A live connection to Traccar's forwarder writes no receipt: there is no Traccar position to prove.
    expect(await receipts(IMEIS.liveOldFix)).toBe(0);

    // Activation is complete on a live record with a valid fix, however old that fix is.
    expect(stored.filter((r) => r.gpsValid && r.liveReceivedAt !== null)).toHaveLength(1);
  });

  it('keeps one row when replay comes first and the live connection follows, and keeps the live proof', async () => {
    const ts = new Date(Date.now() - 120_000);
    await replayFix(IMEIS.replayThenLive, ts);
    const afterReplay = await rows(IMEIS.replayThenLive);
    expect(afterReplay).toHaveLength(1);
    expect(afterReplay[0].recordSource).toBe('replay');

    const saved = await liveSave(IMEIS.replayThenLive, ts);
    // Same record, same fingerprint: the live path added no row.
    expect(saved.inserted).toBe(0);

    const stored = await rows(IMEIS.replayThenLive);
    expect(stored).toHaveLength(1);
    expect(stored[0].fingerprint).toBe(afterReplay[0].fingerprint);
    // The live connection is now proven, and the row says so.
    expect(stored[0].recordSource).toBe('live');
    expect(stored[0].liveReceivedAt).not.toBeNull();
    // The row keeps the moment it first reached us: a later confirmation is not a new arrival.
    expect(stored[0].receivedAt.toISOString()).toBe(afterReplay[0].receivedAt.toISOString());
    // The live confirmation is a later, separate fact - the one the activation screen reports.
    expect(stored[0].liveReceivedAt!.getTime()).toBeGreaterThan(stored[0].receivedAt.getTime());
    // The receipt was written by the replay and is not duplicated by the live write.
    expect(await receipts(IMEIS.replayThenLive)).toBe(1);
    expect(stored.filter((r) => r.gpsValid && r.liveReceivedAt !== null)).toHaveLength(1);
  });

  it('keeps the live proof when replay arrives after the live connection', async () => {
    const ts = new Date(Date.now() - 90_000);
    const saved = await liveSave(IMEIS.liveThenReplay, ts);
    expect(saved.inserted).toBe(1);
    const afterLive = await rows(IMEIS.liveThenReplay);
    expect(afterLive[0].recordSource).toBe('live');
    const liveProof = afterLive[0].liveReceivedAt;
    expect(liveProof).not.toBeNull();

    await replayFix(IMEIS.liveThenReplay, ts);

    const stored = await rows(IMEIS.liveThenReplay);
    expect(stored).toHaveLength(1);
    expect(stored[0].fingerprint).toBe(afterLive[0].fingerprint);
    // Replay must never downgrade a row the device itself delivered.
    expect(stored[0].recordSource).toBe('live');
    expect(stored[0].liveReceivedAt?.toISOString()).toBe(liveProof!.toISOString());
    expect(await receipts(IMEIS.liveThenReplay)).toBe(1);
  });

  it('ends with one live row when both paths write the same record at the same moment', async () => {
    const ts = new Date(Date.now() - 60_000);
    const [summary, saved] = await Promise.all([replayFix(IMEIS.concurrent, ts), liveSave(IMEIS.concurrent, ts)]);
    expect(summary.stored + saved.inserted).toBeGreaterThanOrEqual(1);

    const stored = await rows(IMEIS.concurrent);
    expect(stored).toHaveLength(1);
    expect(stored[0].recordSource).toBe('live');
    expect(stored[0].liveReceivedAt).not.toBeNull();
    expect(await receipts(IMEIS.concurrent)).toBe(1);
    expect(stored.filter((r) => r.gpsValid && r.liveReceivedAt !== null)).toHaveLength(1);
  });
});

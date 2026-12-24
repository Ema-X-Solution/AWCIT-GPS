import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { createPrisma, PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { ForwardListener } from '../src/forward/forward-listener.service';
import { ReplayService } from '../src/forward/replay.service';
import { TraccarClient } from '../src/forward/traccar-client';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '862129085093700';
const TRACCAR_ID = 601;
const SECRET = 'command-reply-test-secret';

/** A real fix, in the shape Traccar forwards and in the shape its table hands back. */
function position(id: number, ts: string, lat: number) {
  return {
    id,
    attributes: { priority: 1, sat: 18, ignition: true, motion: true, power: 12.6, battery: 4.1, io113: 92, odometer: 801922 },
    deviceId: TRACCAR_ID,
    protocol: 'teltonika',
    deviceTime: ts,
    fixTime: ts,
    serverTime: ts,
    valid: true,
    latitude: lat,
    longitude: 50.09342,
    altitude: 4,
    speed: 32.39742,
    course: 190,
  };
}

/**
 * The device's answer to a configuration command, exactly as production stored fourteen of them: a
 * codec 12 frame that Traccar decoded into a position carrying the last fix, `type: 6` and the text.
 */
function answer(id: number, ts: string) {
  return {
    id,
    attributes: { type: 6, result: 'Param ID:101 Value:1', hours: 26768000, motion: false },
    deviceId: TRACCAR_ID,
    protocol: 'teltonika',
    deviceTime: ts,
    fixTime: '2026-12-23T01:20:19.000+00:00',
    serverTime: ts,
    valid: true,
    latitude: 26.43659,
    longitude: 50.09342,
    altitude: 4,
    speed: 0,
    course: 190,
  };
}

const wrapped = (p: Record<string, unknown>) => ({
  position: p,
  device: { id: TRACCAR_ID, name: IMEI, uniqueId: IMEI, status: 'online' },
});

run('a command answer on its way through the ingest', () => {
  const prisma: PrismaClient = createPrisma();
  let app: INestApplicationContext;
  let base: string;
  let deviceId: string;
  let replay: ReplayService;
  let replayRows: Array<Record<string, unknown>> = [];

  const post = (body: unknown): Promise<Response> =>
    fetch(`${base}/ingest/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-awcit-forward-secret': SECRET },
      body: JSON.stringify(body),
    });

  const positions = () => prisma.position.count({ where: { deviceId } });
  const answers = () => prisma.commandReply.findMany({ where: { deviceId }, orderBy: { receivedAt: 'asc' } });

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.FORWARD_SECRET = SECRET;
    // The replay runs on demand here, against a stubbed Traccar, not on its own timer. The token is
    // not used by anything in this suite, but `replay.enabled` is `REPLAY_ENABLED=1` AND a token: with
    // it unset the job answers an empty summary and never reads a row, which looks exactly like a
    // replay that stored nothing.
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_READER = 'api';
    process.env.TRACCAR_TOKEN = 'command-reply-test-token';
    process.env.REPLAY_INTERVAL_SECONDS = '3600';

    await prisma.position.deleteMany({ where: { deviceId } });
    await prisma.commandReply.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    const vehicle = await prisma.vehicle.create({ data: { name: 'Reply truck', plate: 'RPL 001' } });
    const device = await prisma.device.create({
      data: { imei: IMEI, vehicleId: vehicle.id, route: 'gateway', traccarDeviceId: TRACCAR_ID },
    });
    deviceId = device.id;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarClient)
      .useValue({
        // Only this suite's device answers: the database is shared with the other suites, and a stub
        // that answered every device would write these three rows under every other fleet's vehicles.
        positions: async (traccarDeviceId: number) => (traccarDeviceId === TRACCAR_ID ? replayRows : []),
        createDevice: async () => null,
      })
      .compile();
    app = await moduleRef.init();
    base = `http://127.0.0.1:${app.get(ForwardListener).boundPort()}`;
    replay = app.get(ReplayService);
  });

  afterAll(async () => {
    await app?.close();
    await prisma.position.deleteMany({ where: { deviceId } });
    await prisma.commandReply.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Reply truck' } });
    await prisma.$disconnect();
  });

  it('stores the fixes around an answer and never the answer itself', async () => {
    const before = await positions();
    for (const body of [
      wrapped(position(1, '2026-12-23T01:18:39.000+00:00', 26.43659)),
      wrapped(answer(2, '2026-12-23T01:20:21.620+00:00')),
      wrapped(position(3, '2026-12-23T01:28:39.000+00:00', 26.43701)),
    ]) {
      const response = await post(body);
      expect(response.status).toBe(200);
    }

    // Two fixes stored, and the answer kept apart from them.
    expect(await positions()).toBe(before + 2);
    const stored = await answers();
    expect(stored).toHaveLength(1);
    expect(stored[0].text).toBe('Param ID:101 Value:1');
    // The row is what the command log and its ⓘ popup read, with the device it belongs to.
    expect(stored[0].deviceId).toBe(deviceId);

    // Neither the answer's own instant nor its inherited fix became a position.
    const atAnswer = await prisma.position.count({
      where: { deviceId, ts: new Date('2026-12-23T01:20:21.620+00:00') },
    });
    expect(atAnswer).toBe(0);
  });

  it('does not store the same answer twice when Traccar retries it', async () => {
    const before = await answers();
    const response = await post(wrapped(answer(2, '2026-12-23T01:20:21.620+00:00')));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ replies: 0, repliesDuplicate: 1 });
    expect(await answers()).toHaveLength(before.length);
  });

  it('replays the same stream from Traccar without turning the answer into a position', async () => {
    // What the replay job reads out of Traccar's own table for the same three rows.
    replayRows = [
      position(11, '2026-12-23T02:10:00.000+00:00', 26.43800),
      answer(12, '2026-12-23T02:12:30.000+00:00'),
      position(13, '2026-12-23T02:15:00.000+00:00', 26.43900),
    ];
    const before = await positions();
    const beforeAnswers = (await answers()).length;

    const summary = await replay.run({
      from: new Date('2026-12-23T02:00:00.000+00:00'),
      to: new Date('2026-12-23T02:20:00.000+00:00'),
      progress: 'repair',
    });

    // The two fixes arrived, the answer did not, and the page still balances: nothing unaccounted.
    expect(await positions()).toBe(before + 2);
    expect(summary.replies).toBeGreaterThanOrEqual(1);
    expect(summary.unaccounted).toBe(0);
    const stored = await answers();
    expect(stored.length).toBe(beforeAnswers + 1);
    expect(stored[stored.length - 1].text).toBe('Param ID:101 Value:1');
  });

  it('leaves the count of a plain stream of fixes unchanged', async () => {
    const before = await positions();
    for (let i = 0; i < 5; i++) {
      const ts = new Date(Date.UTC(2026, 11, 23, 3, i, 0)).toISOString();
      expect((await post(wrapped(position(100 + i, ts, 26.44 + i / 10_000)))).status).toBe(200);
    }
    expect(await positions()).toBe(before + 5);
  });
});

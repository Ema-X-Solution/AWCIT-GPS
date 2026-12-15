import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { createPrisma, PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { ForwardListener } from '../src/forward/forward-listener.service';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const SECRET = 'test-forward-secret';
const IMEI = '860000000000901';

/** One record in the shape Traccar's forwarder posts. */
function forwarded(overrides: { lat?: number; lon?: number; ts?: string; speed?: number; id?: number } = {}) {
  const ts = overrides.ts ?? '2026-12-14T10:00:00.000+00:00';
  return {
    position: {
      id: overrides.id ?? 0,
      attributes: { sat: 9, ignition: true, power: 12.4, battery: 4.1, io113: 85, motion: true },
      deviceId: 7,
      protocol: 'teltonika',
      serverTime: ts,
      deviceTime: ts,
      fixTime: ts,
      valid: true,
      latitude: overrides.lat ?? 24.7139022,
      longitude: overrides.lon ?? 46.6756658,
      altitude: 10,
      speed: overrides.speed ?? 32.39742,
      course: 48,
    },
    device: { id: 7, uniqueId: IMEI, name: IMEI },
  };
}

run('the Traccar forward endpoint', () => {
  const prisma: PrismaClient = createPrisma();
  let app: INestApplicationContext;
  let base: string;
  let deviceId: string;

  const post = (body: unknown, secret = SECRET): Promise<Response> =>
    fetch(`${base}/ingest/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-awcit-forward-secret': secret },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.FORWARD_SECRET = SECRET;
    process.env.REPLAY_ENABLED = '0';
    await prisma.position.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    const vehicle = await prisma.vehicle.create({ data: { name: 'Forward truck', plate: 'FWD 001' } });
    const device = await prisma.device.create({ data: { imei: IMEI, vehicleId: vehicle.id, route: 'gateway' } });
    deviceId = device.id;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = await moduleRef.init();
    const listener = app.get(ForwardListener);
    base = `http://127.0.0.1:${listener.boundPort()}`;
  });

  afterAll(async () => {
    await app?.close();
    await prisma.position.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Forward truck' } });
    await prisma.$disconnect();
  });

  it('stores a forwarded position once and recognises the same record when it is sent again', async () => {
    const first = await post(forwarded({ ts: '2026-12-14T10:00:00.000+00:00' }));
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ received: 1, stored: 1, duplicate: 0 });

    // A Traccar retry, or a replay run, sends the identical record: nothing new is written.
    const again = await post(forwarded({ ts: '2026-12-14T10:00:00.000+00:00' }));
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ received: 1, stored: 0, duplicate: 1 });

    const rows = await prisma.position.findMany({ where: { deviceId } });
    expect(rows).toHaveLength(1);
    // v2 identity: "v2:" and 64 hex characters.
    expect(rows[0].fingerprint).toHaveLength(67);
    expect(rows[0].fingerprint.startsWith('v2:')).toBe(true);
    expect(rows[0].lat).toBeCloseTo(24.7139022, 6);
    expect(rows[0].speedKmh).toBeCloseTo(60, 1);
  });

  it('takes a batch in one request', async () => {
    const body = [
      forwarded({ ts: '2026-12-14T10:00:30.000+00:00', lat: 24.714 }),
      forwarded({ ts: '2026-12-14T10:01:00.000+00:00', lat: 24.715 }),
      forwarded({ ts: '2026-12-14T10:01:30.000+00:00', lat: 24.716 }),
    ];
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ received: 3, stored: 3, duplicate: 0 });
  });

  it('moves the vehicle state and marks the device seen for a record that is happening now', async () => {
    const now = new Date().toISOString();
    const live = { ...forwarded(), position: { ...forwarded().position, serverTime: now, deviceTime: now, fixTime: now } };
    expect(await (await post(live)).json()).toMatchObject({ stored: 1 });

    const device = await prisma.device.findUnique({ where: { imei: IMEI }, include: { vehicle: true } });
    expect(device?.lastSeenAt).not.toBeNull();
    expect(device?.vehicle?.lastLat).toBeCloseTo(24.7139022, 4);
    expect(device?.vehicle?.ignition).toBe(true);
  });

  it('does not mark a device online from a record that is hours old', async () => {
    // A replay of yesterday's positions must not make an offline device look online.
    await prisma.device.update({ where: { imei: IMEI }, data: { lastSeenAt: null } });
    const old = forwarded({ ts: '2026-12-13T08:00:00.000+00:00' });
    expect(await (await post(old)).json()).toMatchObject({ stored: 1 });
    const device = await prisma.device.findUnique({ where: { imei: IMEI } });
    expect(device?.lastSeenAt).toBeNull();
  });

  it('answers 401 and writes nothing when the secret is wrong', async () => {
    const before = await prisma.position.count({ where: { deviceId } });
    const res = await post(forwarded({ ts: '2026-12-14T10:02:00.000+00:00' }), 'wrong');
    expect(res.status).toBe(401);
    expect(await prisma.position.count({ where: { deviceId } })).toBe(before);
  });

  it('answers 200 for an unregistered device and stores nothing, so the forwarder stops retrying', async () => {
    const unknown = {
      position: { ...forwarded().position, deviceTime: '2026-12-14T10:03:00.000+00:00', fixTime: '2026-12-14T10:03:00.000+00:00' },
      device: { id: 9, uniqueId: '860000000000999' },
    };
    const res = await post(unknown);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ received: 1, stored: 0, rejected: 1 });
  });

  it('stops storing for a device that was switched off', async () => {
    await prisma.device.update({ where: { imei: IMEI }, data: { enabled: false } });
    const res = await post(forwarded({ ts: '2026-12-14T10:04:00.000+00:00' }));
    expect(await res.json()).toMatchObject({ received: 1, stored: 0, rejected: 1 });
    await prisma.device.update({ where: { imei: IMEI }, data: { enabled: true } });
  });

  // Phase 2 turns this on: until the primary key includes the fingerprint, two different records at
  // one instant for one device are one row.
  it('stores two different records that share a timestamp, neither as a duplicate', async () => {
    // A device can send two events inside the same millisecond. They are two records, and the
    // identity key (device, time, fingerprint) is what makes that true in the database.
    const ts = '2026-12-14T10:05:00.000+00:00';
    const first = await post(forwarded({ ts, lat: 24.72, lon: 46.68 }));
    const second = await post(forwarded({ ts, lat: 24.73, lon: 46.69 }));
    expect(await first.json()).toMatchObject({ stored: 1, duplicate: 0 });
    expect(await second.json()).toMatchObject({ stored: 1, duplicate: 0 });
    const rows = await prisma.position.findMany({ where: { deviceId, ts: new Date(ts) } });
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.fingerprint)).size).toBe(2);
  });

  it('rejects a body that is not JSON', async () => {
    const res = await fetch(`${base}/ingest/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-awcit-forward-secret': SECRET },
      body: 'not json',
    });
    expect(res.status).toBe(400);
  });
});

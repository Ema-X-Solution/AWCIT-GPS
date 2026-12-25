import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { sessionToken } from './session-token';

process.env.JWT_SECRET = 'test-secret-test-secret';
const run = process.env.DATABASE_URL ? describe : describe.skip;

/**
 * A day of readings cut into records: start, driving, parking, end.
 *
 * The records are what the history screen lists and numbers on the map, so the numbers checked here
 * are the ones a person would read: how many records, which kind, how long each lasted, what the day
 * covered, and which readings the "invalid coordinates" switch lets in.
 */
run('vehicle history', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let auth: { Authorization: string };
  let viewer: { Authorization: string };
  let vehicleId = '';
  let otherVehicleId = '';
  let deviceId = '';

  const get = (path: string, as = auth) => request(app.getHttpServer()).get(path).set(as);
  const history = async (query: string, as = auth) => (await get(`/vehicles/${vehicleId}/history?${query}`, as).expect(200)).body;

  /** One stored reading, shaped the way the writer stores it. */
  const position = (fields: { ts: string; speedKmh: number; lat?: number; lon?: number; gpsValid?: boolean }) =>
    prisma.position.create({
      data: {
        deviceId,
        vehicleId,
        ts: new Date(fields.ts),
        lat: fields.lat ?? 24.7,
        lon: fields.lon ?? 46.6,
        speedKmh: fields.speedKmh,
        heading: 0,
        altitude: 600,
        gpsValid: fields.gpsValid ?? true,
        attributes: {},
        fingerprint: `h-${fields.ts}-${fields.lat ?? 24.7}`,
      },
    });

  beforeAll(async () => {
    await prisma.user.deleteMany();
    await prisma.vehicle.deleteMany();
    const admin = await prisma.user.create({
      data: { email: 'history-admin@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'admin' },
    });
    const viewerRow = await prisma.user.create({
      data: { email: 'history-viewer@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'viewer' },
    });

    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();

    const login = async (email: string) =>
      sessionToken((await request(app.getHttpServer()).post('/auth/login').send({ email, password: 'pw-123456' }))) as string;
    auth = { Authorization: `Bearer ${await login('history-admin@awcit.test')}` };
    viewer = { Authorization: `Bearer ${await login('history-viewer@awcit.test')}` };

    vehicleId = (await prisma.vehicle.create({ data: { name: 'history-a' } })).id;
    otherVehicleId = (await prisma.vehicle.create({ data: { name: 'history-b' } })).id;
    await prisma.vehicleAccess.create({ data: { vehicleId, userId: viewerRow.id } });
    deviceId = (await prisma.device.create({ data: { imei: '869300000777001', protocol: 'teltonika', vehicleId } })).id;

    // 08:00-08:30 driving, 08:30-08:50 parked, 08:50-09:10 driving again.
    const at = (minutes: number) => new Date(Date.UTC(2026, 11, 19, 8, 0, 0) + minutes * 60_000).toISOString();
    for (let m = 0; m < 30; m += 5) await position({ ts: at(m), speedKmh: 40 + m, lat: 24.7 + m * 0.001 });
    for (let m = 30; m <= 50; m += 5) await position({ ts: at(m), speedKmh: 0, lat: 24.73 });
    for (let m = 55; m <= 70; m += 5) await position({ ts: at(m), speedKmh: 60, lat: 24.74 + (m - 55) * 0.001 });
  });

  afterAll(async () => { await app?.close(); await prisma.$disconnect(); });

  it('cuts the day into start, driving, parking, driving and end', async () => {
    const body = await history(`from=2026-12-19T08:00:00Z&to=2026-12-19T09:15:00Z`);
    const kinds = body.segments.map((s: { kind: string }) => s.kind);
    expect(kinds).toEqual(['start', 'driving', 'parking', 'driving', 'end']);
    // Station numbers are the order on the map: the first record is 0 and they never repeat.
    expect(body.segments.map((s: { index: number }) => s.index)).toEqual([0, 1, 2, 3, 4]);
    const parking = body.segments.find((s: { kind: string }) => s.kind === 'parking');
    expect(parking.stoppedSec).toBe(20 * 60);
    expect(parking.movingSec).toBe(0);
    expect(body.totals.maxSpeedKmh).toBe(65);
    expect(body.totals.movingSec).toBe(45 * 60);
    expect(body.totals.distanceM).toBeGreaterThan(0);
    expect(body.totals.points).toBe(15);
    expect(body.route).toHaveLength(15);
  });

  it('keeps a stop shorter than the threshold inside the drive, and splits it when the threshold allows', async () => {
    // A one-minute standstill inside the second drive.
    await position({ ts: '2026-12-19T08:57:00Z', speedKmh: 0, lat: 24.745 });
    await position({ ts: '2026-12-19T08:58:00Z', speedKmh: 0, lat: 24.745 });
    const threeMinutes = await history(`from=2026-12-19T08:00:00Z&to=2026-12-19T09:15:00Z`);
    expect(threeMinutes.segments.filter((s: { kind: string }) => s.kind === 'parking')).toHaveLength(1);
    // And it does not cut the drive around it in two: a red light is not a record, so the second
    // drive stays one stretch, with the minute it stood still inside its own stopped time.
    const drives = threeMinutes.segments.filter((s: { kind: string }) => s.kind === 'driving');
    expect(drives).toHaveLength(2);
    // The stretch's own moving and stopped time add up to its length, with the standstill counted as
    // stopped rather than dropped: 08:55-09:10 holds the minute it stood still.
    const second = drives[1];
    expect(second.stoppedSec).toBeGreaterThan(0);
    expect(second.movingSec + second.stoppedSec).toBe(Math.round((second.endedAt - second.startedAt) / 1000));
    const thirtySeconds = await history(`from=2026-12-19T08:00:00Z&to=2026-12-19T09:15:00Z&stopSec=30`);
    expect(thirtySeconds.segments.filter((s: { kind: string }) => s.kind === 'parking')).toHaveLength(2);
  });

  it('leaves invalid fixes out unless the caller asks for them', async () => {
    const before = await history(`from=2026-12-19T08:00:00Z&to=2026-12-19T09:15:00Z`);
    await position({ ts: '2026-12-19T08:12:00Z', speedKmh: 45, lat: 24.8, gpsValid: false });
    const valid = await history(`from=2026-12-19T08:00:00Z&to=2026-12-19T09:15:00Z`);
    expect(valid.totals.points).toBe(before.totals.points);
    const withInvalid = await history(`from=2026-12-19T08:00:00Z&to=2026-12-19T09:15:00Z&invalid=1`);
    expect(withInvalid.totals.points).toBe(before.totals.points + 1);
    expect(withInvalid.route.some((p: { valid: boolean }) => p.valid === false)).toBe(true);
  });

  it('makes the records add up to the day', async () => {
    const body = await history(`from=2026-12-19T08:00:00Z&to=2026-12-19T09:15:00Z`);
    // Two numbers that are meant to be the same number: the day's distance is the sum of its records,
    // computed once, so a step from a moving reading into the stop it came to belongs to the drive and
    // never shows up as a day longer than its own records.
    const sum = body.segments.reduce((total: number, s: { distanceM: number }) => total + s.distanceM, 0);
    expect(sum).toBe(body.totals.distanceM);
  });

  it("lists the day's alerts beside the records, in the order they fired, and leaves out the ones outside the range", async () => {
    await prisma.alert.deleteMany({ where: { vehicleId } });
    const alert = (fields: { at: string; message: string; lat?: number | null; lon?: number | null; speedKmh?: number | null }) =>
      prisma.alert.create({
        data: {
          vehicleId,
          type: 'stop_duration',
          message: fields.message,
          occurredAt: new Date(fields.at),
          lat: fields.lat ?? null,
          lon: fields.lon ?? null,
          speedKmh: fields.speedKmh ?? null,
        },
      });
    // Deliberately out of order, so the answer's own ordering is what puts them right.
    await alert({ at: '2026-12-19T08:35:00Z', message: 'مدة التوقف: توقف لمدة 5 دقيقه', lat: 24.73, lon: 46.6 });
    await alert({ at: '2026-12-19T08:20:00Z', message: 'تجاوز السرعه: السرعه 90 كم/س والحد 80 كم/س', lat: 24.71, lon: 46.61, speedKmh: 90 });
    // An alert with no fix: the card still shows, the map has no place for it.
    await alert({ at: '2026-12-19T08:45:00Z', message: 'بداية الحركة' });
    // Outside the range the request asks about.
    await alert({ at: '2026-12-20T08:00:00Z', message: 'مدة التوقف: توقف لمدة 5 دقيقه' });

    const body = await history(`from=2026-12-19T08:00:00Z&to=2026-12-19T09:15:00Z`);
    expect(body.events.map((e: { message: string }) => e.message)).toEqual([
      'تجاوز السرعه: السرعه 90 كم/س والحد 80 كم/س',
      'مدة التوقف: توقف لمدة 5 دقيقه',
      'بداية الحركة',
    ]);
    expect(body.eventsTruncated).toBe(false);
    const first = body.events[0];
    expect(first.type).toBe('stop_duration');
    expect(first.occurredAt).toBe('2026-12-19T08:20:00.000Z');
    expect(first.speedKmh).toBe(90);
    expect(first.lat).toBeCloseTo(24.71);
    expect(body.events[2].lat).toBeNull();
    // The records are the day's own: the alerts beside them change nothing about them.
    expect(body.segments.map((s: { kind: string }) => s.kind)).toEqual(['start', 'driving', 'parking', 'driving', 'end']);
  });

  it('refuses a range that runs backwards, a missing end, and one longer than the cap', async () => {
    await get(`/vehicles/${vehicleId}/history?from=2026-12-19T09:00:00Z&to=2026-12-19T08:00:00Z`).expect(400);
    await get(`/vehicles/${vehicleId}/history?from=2026-12-19T08:00:00Z`).expect(400);
    await get(`/vehicles/${vehicleId}/history?from=2026-01-01T00:00:00Z&to=2026-12-19T00:00:00Z`).expect(400);
  });

  it('answers a vehicle the account cannot see as missing', async () => {
    const response = await get(`/vehicles/${otherVehicleId}/history?from=2026-12-19T08:00:00Z&to=2026-12-19T09:15:00Z`, viewer).expect(404);
    expect(response.body.message).toBeDefined();
  });
});

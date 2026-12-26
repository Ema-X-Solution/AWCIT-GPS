import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { PrismaClient } from '@awcit/db';
import { assertPlatformZone, createTestPrisma } from './support/test-database';

process.env.JWT_SECRET = 'test-secret-test-secret';
const run = process.env.DATABASE_URL ? describe : describe.skip;

/** The daily summary totals in the database: days cut in the caller's timezone, stops split at midnight. */
run('reports summary', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let auth: { Authorization: string };
  let viewer: { Authorization: string };
  let a = '';
  let b = '';

  const get = (path: string, as = auth) => request(app.getHttpServer()).get(path).set(as);
  const summary = async (query: string, as = auth) => (await get(`/reports/summary?${query}`, as).expect(200)).body;
  const at = (iso: string) => new Date(iso);

  /** A finished trip, as ingest would have stored it. */
  const trip = (vehicleId: string, from: string, to: string, distanceM: number, maxSpeedKmh: number) =>
    prisma.trip.create({
      data: {
        vehicleId, startedAt: at(from), endedAt: at(to), lastMovingAt: at(to),
        startLat: 31, startLon: 30, endLat: 31.01, endLon: 30.01, distanceM, maxSpeedKmh,
      },
    });

  beforeAll(async () => {
    await prisma.user.deleteMany();
    await prisma.vehicle.deleteMany();
    const admin = await prisma.user.create({
      data: { email: 'reports-admin@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'admin' },
    });
    const viewerRow = await prisma.user.create({
      data: { email: 'reports-viewer@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'viewer' },
    });

    await assertPlatformZone(prisma);
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();

    const login = async (email: string) =>
      (await request(app.getHttpServer()).post('/auth/login').send({ email, password: 'pw-123456' })).body.token as string;
    auth = { Authorization: `Bearer ${await login('reports-admin@awcit.test')}` };
    viewer = { Authorization: `Bearer ${await login('reports-viewer@awcit.test')}` };

    a = (await prisma.vehicle.create({ data: { name: 'reports-a' } })).id;
    b = (await prisma.vehicle.create({ data: { name: 'reports-b' } })).id;
    await prisma.vehicleAccess.create({ data: { vehicleId: a, userId: viewerRow.id } });

    // 08:00-08:30 and 09:00-09:15 Cairo on 1 December, with a 30 minute stop between them.
    await trip(a, '2026-12-01T05:00:00Z', '2026-12-01T05:30:00Z', 10_000, 80);
    await trip(a, '2026-12-01T07:00:00Z', '2026-12-01T07:15:00Z', 5_000, 90);
    // 23:30 Cairo on 1 December to 03:00 Cairo on 2 December: a stop that crosses local midnight.
    await trip(b, '2026-12-01T20:00:00Z', '2026-12-01T21:30:00Z', 20_000, 100);
    await trip(b, '2026-12-02T01:00:00Z', '2026-12-02T01:30:00Z', 7_000, 60);
    expect(admin.id).toBeTruthy();
  });

  afterAll(async () => {
    await prisma.user.deleteMany();
    await prisma.vehicle.deleteMany();
    await app?.close();
    await prisma.$disconnect();
  });

  it('totals trips, distance, speed and the stop in the platform\'s zone, whatever tz the caller sends', async () => {
    // `tz=Africa/Cairo` on purpose: the summary answers in the platform's zone, so the days below are
    // Riyadh's (08:00-08:30 and 10:00-10:15) and the caller's zone changes nothing.
    const rows = await summary('from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z&tz=Africa/Cairo');
    const row = rows.find((r: { vehicleId: string; day: string }) => r.vehicleId === a && r.day === '2026-12-01');
    // 08:30-10:00 Riyadh between the two trips, then 10:15 to Riyadh's midnight.
    expect(row).toEqual({ vehicleId: a, day: '2026-12-01', trips: 2, distanceM: 15_000, maxSpeedKmh: 90, driveMinutes: 45, stopMinutes: 90 + 825 });
    // The stop that ran past midnight is cut: the next day carries the 00:00-03:00 tail and no trip.
    const tail = rows.find((r: { vehicleId: string; day: string }) => r.vehicleId === a && r.day === '2026-12-02');
    expect(tail).toEqual({ vehicleId: a, day: '2026-12-02', trips: 0, distanceM: 0, maxSpeedKmh: 0, driveMinutes: 0, stopMinutes: 180 });
  });

  it('puts a trip on the day it started, and the stop after it on the next day', async () => {
    const rows = await summary('from=2026-12-01T00:00:00Z&to=2026-12-03T00:00:00Z&tz=Africa/Cairo');
    const first = rows.find((r: { vehicleId: string; day: string }) => r.vehicleId === b && r.day === '2026-12-01');
    const second = rows.find((r: { vehicleId: string; day: string }) => r.vehicleId === b && r.day === '2026-12-02');
    // The trip runs 23:00 to 00:30 Riyadh, so it belongs to the day it started and leaves no stop there.
    expect(first.trips).toBe(1);
    expect(first.stopMinutes).toBe(0);
    // The stop after it: 00:30 to 04:00, then 04:30 to Riyadh's midnight.
    expect(second.stopMinutes).toBe(210 + 1170);
    expect(second.trips).toBe(1);
  });

  it('answers one vehicle only when asked for it', async () => {
    // The range ends on Riyadh's midnight, so the days are exactly the two the trips fall in.
    const rows = await summary(`from=2026-12-01T00:00:00Z&to=2026-12-02T21:00:00Z&vehicleId=${b}`);
    expect(rows.every((r: { vehicleId: string }) => r.vehicleId === b)).toBe(true);
    expect(rows.length).toBe(2);
  });

  it('hides a vehicle the account cannot see', async () => {
    const rows = await summary(`from=2026-12-01T00:00:00Z&to=2026-12-03T00:00:00Z&vehicleId=${b}`, viewer);
    expect(rows).toEqual([]);
    const visible = await summary('from=2026-12-01T00:00:00Z&to=2026-12-03T00:00:00Z', viewer);
    expect(visible.length).toBeGreaterThan(0);
    expect(await summary("from=2026-12-01T00:00:00Z&to=2026-12-03T00:00:00Z&vehicleId=all", viewer)).toEqual(visible);
    expect(visible.every((r: { vehicleId: string }) => r.vehicleId === a)).toBe(true);
  });

  it('rejects a range that runs backwards', async () => {
    await get('/reports/summary?from=2026-12-03T00:00:00Z&to=2026-12-01T00:00:00Z').expect(400);
    await get('/reports/summary?to=2026-12-01T00:00:00Z').expect(400);
  });

  it('totals a fleet far past the old 2000-row page limit', async () => {
    const big = (await prisma.vehicle.create({ data: { name: 'reports-big' } })).id;
    const day = Date.UTC(2026, 11, 5, 6, 0, 0);
    await prisma.trip.createMany({
      data: Array.from({ length: 2500 }, (_, i) => ({
        vehicleId: big,
        startedAt: new Date(day + i * 20_000),
        endedAt: new Date(day + i * 20_000 + 15_000),
        lastMovingAt: new Date(day + i * 20_000 + 15_000),
        startLat: 31, startLon: 30, endLat: 31, endLon: 30, distanceM: 1000, maxSpeedKmh: 70,
      })),
    });
    // The range ends on Riyadh's midnight, not UTC's: the trips run 09:00-22:53 Riyadh on the 5th, and
    // a range that ends at 03:00 on the 6th leaves a trailing stop that lands on a second day.
    const rows = await summary('from=2026-12-05T00:00:00Z&to=2026-12-05T21:00:00Z&vehicleId=' + big);
    expect(rows.length).toBe(1);
    expect(rows[0].trips).toBe(2500);
    const first = await get("/vehicles/" + big + "/trips?limit=2000").expect(200);
    const next = await get("/vehicles/" + big + "/trips?limit=2000&offset=2000").expect(200);
    expect(new Set([...first.body, ...next.body].map(t => t.id)).size).toBe(2500);
    expect(rows[0].distanceM).toBe(2_500_000);
    await prisma.vehicle.delete({ where: { id: big } });
  });
});

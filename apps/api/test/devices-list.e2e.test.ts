import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { createTestPrisma } from './support/test-database';

/**
 * GET /devices: what a caller asks for, and what a caller is allowed to see.
 *
 * The route used to ignore its query string and answer with the whole fleet - 3,423 devices and 5.6 MB
 * for a caller that asked about one IMEI - and it answered with every account's devices. These tests
 * are the contract: the two filters, the account scope, and a page that cannot be asked to be unbounded.
 */
process.env.JWT_SECRET = 'test-secret-test-secret';
const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEIS = ['LIST-0001', 'LIST-0002', 'LIST-0003', 'LIST-0004'];

run('GET /devices', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let admin: string;
  let viewer: string;
  let vehicleA = '';
  let vehicleB = '';
  let vehicleC = '';
  let vehicleD = '';

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const login = async (email: string) =>
    request(app.getHttpServer()).post('/auth/login').send({ email, password: 'pw-123456' });

  beforeAll(async () => {
    await prisma.device.deleteMany({ where: { imei: { in: IMEIS } } });
    await prisma.user.deleteMany({ where: { email: { in: ['list-admin@awcit.test', 'list-viewer@awcit.test'] } } });
    await prisma.vehicle.deleteMany({ where: { name: { in: ['list vehicle A', 'list vehicle B', 'list vehicle C', 'list vehicle D'] } } });

    await prisma.user.create({ data: { email: 'list-admin@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'admin' } });
    const viewerUser = await prisma.user.create({ data: { email: 'list-viewer@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'viewer' } });

    // A vehicle carries one device (devices_one_per_vehicle_idx), so the fixtures are one vehicle each.
    const [a, b, c, d] = await Promise.all([
      prisma.vehicle.create({ data: { name: 'list vehicle A' } }),
      prisma.vehicle.create({ data: { name: 'list vehicle B' } }),
      prisma.vehicle.create({ data: { name: 'list vehicle C' } }),
      prisma.vehicle.create({ data: { name: 'list vehicle D' } }),
    ]);
    vehicleA = a.id; vehicleB = b.id; vehicleC = c.id; vehicleD = d.id;
    // The viewer's account holds A, B and C. Vehicle D belongs to another account and is never shared.
    await prisma.vehicleAccess.createMany({
      data: [a, b, c].map((v) => ({ vehicleId: v.id, userId: viewerUser.id })),
    });

    await prisma.device.createMany({
      data: [
        { imei: 'LIST-0001', vehicleId: a.id, route: 'direct', protocol: 'teltonika' },
        { imei: 'LIST-0002', vehicleId: b.id, route: 'direct', protocol: 'teltonika' },
        { imei: 'LIST-0003', vehicleId: c.id, route: 'direct', protocol: 'teltonika' },
        { imei: 'LIST-0004', vehicleId: d.id, route: 'direct', protocol: 'teltonika' },
      ],
    });

    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    admin = (await login('list-admin@awcit.test')).body.token;
    viewer = (await login('list-viewer@awcit.test')).body.token;
  });

  afterAll(async () => {
    // Only the rows this file made, named exactly: a prefix or a whole-table delete would reach rows
    // another suite counts.
    await prisma.device.deleteMany({ where: { imei: { in: IMEIS } } });
    await prisma.vehicle.deleteMany({ where: { id: { in: [vehicleA, vehicleB, vehicleC, vehicleD] } } });
    await prisma.user.deleteMany({ where: { email: { in: ['list-admin@awcit.test', 'list-viewer@awcit.test'] } } });
    await app.close();
    await prisma.$disconnect();
  });

  test('filters by IMEI, so a caller asking about one device is not handed the fleet', async () => {
    const r = await request(app.getHttpServer()).get('/devices?imei=LIST-0004').set(auth(admin)).expect(200);
    expect(r.body.map((d: { imei: string }) => d.imei)).toEqual(['LIST-0004']);
  });

  test('filters by vehicle', async () => {
    const r = await request(app.getHttpServer()).get(`/devices?vehicleId=${vehicleA}`).set(auth(admin)).expect(200);
    expect(r.body.map((d: { imei: string }) => d.imei)).toEqual(['LIST-0001']);
  });

  test('an account sees its own devices and no one else\'s', async () => {
    const r = await request(app.getHttpServer()).get('/devices').set(auth(viewer)).expect(200);
    expect(r.body.map((d: { imei: string }) => d.imei).sort()).toEqual(['LIST-0001', 'LIST-0002', 'LIST-0003']);
    // And asking for another account's vehicle is a 404, not an empty list that confirms it exists.
    await request(app.getHttpServer()).get(`/devices?vehicleId=${vehicleD}`).set(auth(viewer)).expect(404);
  });

  test('pages, and says how many there are', async () => {
    // The viewer's account holds exactly three devices, so the total is a number this file controls.
    const first = await request(app.getHttpServer()).get('/devices?limit=2&offset=0').set(auth(viewer)).expect(200);
    expect(first.body.total).toBe(3);
    expect(first.body.rows).toHaveLength(2);
    const second = await request(app.getHttpServer()).get('/devices?limit=2&offset=2').set(auth(viewer)).expect(200);
    expect(second.body.rows).toHaveLength(1);
    const ids = [...first.body.rows, ...second.body.rows].map((d: { id: string }) => d.id);
    expect(new Set(ids).size).toBe(3);
  });

  test('caps the page, so no caller can ask for the whole fleet', async () => {
    const r = await request(app.getHttpServer()).get('/devices?limit=100000').set(auth(admin)).expect(200);
    expect(r.body.limit).toBe(1000);
    expect(r.body.rows.length).toBeLessThanOrEqual(1000);
  });
});

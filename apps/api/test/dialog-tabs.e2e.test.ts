import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { PrismaClient } from '@awcit/db';

process.env.JWT_SECRET = 'test-secret-test-secret';
const run = process.env.DATABASE_URL ? describe : describe.skip;

/** The maintenance and cameras tabs: per-vehicle rows, search, sort and paging. */
run('vehicle dialog tabs', () => {
  const prisma = new PrismaClient();
  let app: INestApplication;
  let auth: { Authorization: string };
  let viewer: { Authorization: string };
  let vehicleId: string;

  const get = (path: string, as = auth) => request(app.getHttpServer()).get(path).set(as);
  const post = (path: string, body: object, as = auth) => request(app.getHttpServer()).post(path).set(as).send(body);
  const patch = (path: string, body: object, as = auth) => request(app.getHttpServer()).patch(path).set(as).send(body);
  const del = (path: string, as = auth) => request(app.getHttpServer()).delete(path).set(as);

  beforeAll(async () => {
    await prisma.vehicleCamera.deleteMany();
    await prisma.cameraModel.deleteMany();
    await prisma.vehicleService.deleteMany();
    await prisma.alert.deleteMany();
    await prisma.device.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.user.deleteMany();
    await prisma.user.create({ data: { email: 'admin@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'admin' } });
    await prisma.user.create({ data: { email: 'viewer@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'viewer' } });

    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();

    const login = async (email: string) =>
      (await request(app.getHttpServer()).post('/auth/login').send({ email, password: 'pw-123456' })).body.token as string;
    auth = { Authorization: `Bearer ${await login('admin@awcit.test')}` };
    viewer = { Authorization: `Bearer ${await login('viewer@awcit.test')}` };

    const vehicle = await post('/vehicles', { name: 'شاحنة الصيانة', plate: 'SRV-1' }).expect(201);
    vehicleId = vehicle.body.id;
  });

  afterAll(async () => { await app.close(); await prisma.$disconnect(); });

  test('services: add, list with search, sort and paging, then edit and delete', async () => {
    const oil = await post(`/vehicles/${vehicleId}/services`, { name: 'تغيير زيت', expiresAt: '2026-12-31' }).expect(201);
    expect(oil.body).toMatchObject({ name: 'تغيير زيت', expired: false, vehicleId });
    const old = await post(`/vehicles/${vehicleId}/services`, { name: 'فحص دوري', expiresAt: '2020-01-01' }).expect(201);
    expect(old.body.expired).toBe(true);
    const open = await post(`/vehicles/${vehicleId}/services`, { name: 'بدون تاريخ' }).expect(201);
    expect(open.body).toMatchObject({ expiresAt: null, expired: false });

    const list = (await get(`/vehicles/${vehicleId}/services`).expect(200)).body;
    expect(list).toMatchObject({ total: 3, page: 1, pageSize: 20, totalPages: 1 });
    expect(list.items.map((s: { name: string }) => s.name)).toEqual(['بدون تاريخ', 'تغيير زيت', 'فحص دوري']);

    expect((await get(`/vehicles/${vehicleId}/services?q=زيت`).expect(200)).body.total).toBe(1);
    const byExpiry = (await get(`/vehicles/${vehicleId}/services?sort=expiresAt&dir=desc`).expect(200)).body;
    expect(byExpiry.items[0].expiresAt).toContain('2026-12-31');
    expect(byExpiry.items[2].expiresAt).toBeNull();

    const renamed = await patch(`/vehicles/${vehicleId}/services/${oil.body.id}`, { name: 'تغيير زيت وفلتر' }).expect(200);
    expect(renamed.body.name).toBe('تغيير زيت وفلتر');
    expect(renamed.body.expiresAt).toContain('2026-12-31');

    await del(`/vehicles/${vehicleId}/services/${old.body.id}`).expect(204);
    expect((await get(`/vehicles/${vehicleId}/services`).expect(200)).body.total).toBe(2);

    // Unknown vehicle, unknown service, a viewer and a bad date are all refused.
    await post('/vehicles/3f1a6f0e-0d3d-4f4f-9f0e-111111111111/services', { name: 'x' }).expect(404);
    await del(`/vehicles/${vehicleId}/services/3f1a6f0e-0d3d-4f4f-9f0e-111111111111`).expect(404);
    await post(`/vehicles/${vehicleId}/services`, { name: 'x' }, viewer).expect(401);
    await post(`/vehicles/${vehicleId}/services`, { name: 'x', expiresAt: 'ليس تاريخ' }).expect(400);
  });

  test('cameras: a catalogue model, linking it to the vehicle, and the guards', async () => {
    const model = await post('/camera-models', { name: 'كاميرا أمامية' }).expect(201);
    expect(model.body).toMatchObject({ name: 'كاميرا أمامية', cameraCount: 0 });
    await post('/camera-models', { name: 'كاميرا أمامية' }).expect(409);
    await post('/camera-models', { name: 'كاميرا خلفية' }).expect(201);

    expect((await get('/camera-models').expect(200)).body).toMatchObject({ total: 2 });
    expect((await get('/camera-models?q=خلفية').expect(200)).body.total).toBe(1);

    const linked = await post(`/vehicles/${vehicleId}/cameras`, { cameraModelId: model.body.id, name: 'أمامية' }).expect(201);
    expect(linked.body).toMatchObject({ cameraModelId: model.body.id, modelName: 'كاميرا أمامية', name: 'أمامية' });
    // The same camera on the same vehicle is refused, and so is an unknown model.
    await post(`/vehicles/${vehicleId}/cameras`, { cameraModelId: model.body.id, name: 'أمامية' }).expect(409);
    await post(`/vehicles/${vehicleId}/cameras`, { cameraModelId: '3f1a6f0e-0d3d-4f4f-9f0e-111111111111' }).expect(404);

    const list = (await get(`/vehicles/${vehicleId}/cameras`).expect(200)).body;
    expect(list).toMatchObject({ total: 1, totalPages: 1 });
    expect(list.items[0].modelName).toBe('كاميرا أمامية');
    expect((await get(`/vehicles/${vehicleId}/cameras?q=أمام`).expect(200)).body.total).toBe(1);
    expect((await get(`/vehicles/${vehicleId}/cameras?q=لا يوجد`).expect(200)).body.total).toBe(0);

    // A model in use cannot be deleted, and the count shows why.
    expect((await get('/camera-models?q=أمامية').expect(200)).body.items[0].cameraCount).toBe(1);
    await del(`/camera-models/${model.body.id}`).expect(409);

    await del(`/vehicles/${vehicleId}/cameras/${linked.body.id}`).expect(204);
    expect((await get(`/vehicles/${vehicleId}/cameras`).expect(200)).body.total).toBe(0);
    await del(`/camera-models/${model.body.id}`).expect(204);
    expect((await get('/camera-models').expect(200)).body.total).toBe(1);

    // A viewer can read but not write.
    await get('/camera-models', viewer).expect(200);
    await post('/camera-models', { name: 'x' }, viewer).expect(401);
  });
});

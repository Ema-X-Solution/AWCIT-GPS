import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { PrismaClient } from '@awcit/db';

process.env.JWT_SECRET = 'test-secret-test-secret';
const run = process.env.DATABASE_URL ? describe : describe.skip;

/** Groups CRUD and the vehicle list filters, against a real database. */
run('groups and vehicle list filters', () => {
  const prisma = new PrismaClient();
  let app: INestApplication;
  let auth: { Authorization: string };
  let viewer: { Authorization: string };
  const id: Record<string, string> = {};

  beforeAll(async () => {
    await prisma.group.deleteMany();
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

    // One vehicle per status: moving, idle, stopped and offline (older than the 10 min window).
    const now = Date.now();
    const make = async (name: string, state: object) => {
      const created = await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name }).expect(201);
      await prisma.vehicle.update({ where: { id: created.body.id }, data: state });
      id[name] = created.body.id;
    };
    await make('متحركة', { lastPositionAt: new Date(now - 60_000), lastSpeedKmh: 50, ignition: true });
    await make('خاملة', { lastPositionAt: new Date(now - 60_000), lastSpeedKmh: 0, ignition: true });
    await make('واقفة', { lastPositionAt: new Date(now - 60_000), lastSpeedKmh: 0, ignition: false });
    await make('قديمة', { lastPositionAt: new Date(now - 60 * 60_000), lastSpeedKmh: 0, ignition: false });
  });

  afterAll(async () => { await app.close(); await prisma.$disconnect(); });

  const list = async (query = '') => (await request(app.getHttpServer()).get(`/vehicles${query}`).set(auth).expect(200)).body;
  const names = (rows: { name: string }[]) => rows.map((v) => v.name).sort();

  test('without paging the list is still the plain array the map reads', async () => {
    const rows = await list();
    expect(Array.isArray(rows)).toBe(true);
    expect(rows).toHaveLength(4);
    const statusOf = Object.fromEntries(rows.map((v: { name: string; status: string }) => [v.name, v.status]));
    expect(statusOf).toEqual({ متحركة: 'moving', خاملة: 'idle', واقفة: 'stopped', قديمة: 'offline' });
    expect(rows[0].groups).toEqual([]);
  });

  test('each status filters to the vehicles it describes', async () => {
    expect(names(await list('?status=moving'))).toEqual(['متحركة']);
    expect(names(await list('?status=idle'))).toEqual(['خاملة']);
    expect(names(await list('?status=stopped'))).toEqual(['واقفة']);
    expect(names(await list('?status=offline'))).toEqual(['قديمة']);
    expect(names(await list('?status=moving,stopped'))).toEqual(['متحركة', 'واقفة'].sort());
    expect(names(await list('?status=moving&status=offline'))).toEqual(['متحركة', 'قديمة'].sort());
  });

  test('an unknown status is rejected instead of silently ignored', async () => {
    await request(app.getHttpServer()).get('/vehicles?status=flying').set(auth).expect(400);
  });

  test('last contact from/to works in minutes', async () => {
    expect(names(await list('?lastContactMinutesFrom=30'))).toEqual(['قديمة']);
    expect(names(await list('?lastContactMinutesTo=5'))).toEqual(['خاملة', 'متحركة', 'واقفة'].sort());
    expect(names(await list('?lastContactMinutesFrom=0&lastContactMinutesTo=90'))).toHaveLength(4);
    await request(app.getHttpServer()).get('/vehicles?lastContactMinutesFrom=30&lastContactMinutesTo=5').set(auth).expect(400);
  });

  test('paging returns a total and slices the list', async () => {
    const first = await list('?page=1&pageSize=2');
    expect(first).toMatchObject({ total: 4, page: 1, pageSize: 2, totalPages: 2 });
    expect(first.items).toHaveLength(2);
    const second = await list('?page=2&pageSize=2');
    expect(second.items).toHaveLength(2);
    expect([...first.items, ...second.items].map((v: { id: string }) => v.id).sort())
      .toEqual(Object.values(id).sort());
  });

  test('sorting follows the requested column', async () => {
    const rows = await list('?sort=speedKmh&order=desc&page=1&pageSize=4');
    expect(rows.items[0].name).toBe('متحركة');
  });

  test('groups are created with their vehicles and count them', async () => {
    const created = await request(app.getHttpServer()).post('/groups').set(auth)
      .send({ name: 'شاحنات', vehicleIds: [id['متحركة'], id['خاملة']] }).expect(201);
    expect(created.body).toMatchObject({ name: 'شاحنات', vehicleCount: 2 });
    expect(created.body.vehicleIds.sort()).toEqual([id['متحركة'], id['خاملة']].sort());
    id['group'] = created.body.id;

    const all = await request(app.getHttpServer()).get('/groups').set(auth).expect(200);
    expect(all.body).toHaveLength(1);
    expect(all.body[0].vehicleCount).toBe(2);

    await request(app.getHttpServer()).post('/groups').set(auth).send({ name: 'شاحنات' }).expect(409);
    await request(app.getHttpServer()).post('/groups').set(auth)
      .send({ name: 'أخرى', vehicleIds: ['3f1a6f0e-0d3d-4f4f-9f0e-111111111111'] }).expect(400);
    await request(app.getHttpServer()).post('/groups').set(viewer).send({ name: 'ممنوعة' }).expect(401);
  });

  test('the vehicle list filters and reports by group', async () => {
    expect(names(await list(`?groupIds=${id['group']}`))).toEqual(['خاملة', 'متحركة'].sort());
    expect(names(await list('?ungrouped=true'))).toEqual(['قديمة', 'واقفة'].sort());
    const rows = await list(`?groupIds=${id['group']}`);
    expect(rows[0].groups).toEqual([{ id: id['group'], name: 'شاحنات' }]);
  });

  test('a group can be renamed and its membership changed', async () => {
    const renamed = await request(app.getHttpServer()).patch(`/groups/${id['group']}`).set(auth)
      .send({ name: 'شاحنات الشمال' }).expect(200);
    expect(renamed.body).toMatchObject({ name: 'شاحنات الشمال', vehicleCount: 2 });

    const added = await request(app.getHttpServer()).post(`/groups/${id['group']}/vehicles`).set(auth)
      .send({ vehicleIds: [id['واقفة']] }).expect(201);
    expect(added.body).toMatchObject({ added: 1, vehicleCount: 3 });
    // Adding a vehicle that is already in the group is a no-op, not an error.
    const again = await request(app.getHttpServer()).post(`/groups/${id['group']}/vehicles`).set(auth)
      .send({ vehicleIds: [id['واقفة']] }).expect(201);
    expect(again.body).toMatchObject({ added: 0, vehicleCount: 3 });

    const removed = await request(app.getHttpServer()).delete(`/groups/${id['group']}/vehicles/${id['واقفة']}`)
      .set(auth).expect(200);
    expect(removed.body.vehicleCount).toBe(2);

    const replaced = await request(app.getHttpServer()).patch(`/groups/${id['group']}`).set(auth)
      .send({ vehicleIds: [id['قديمة']] }).expect(200);
    expect(replaced.body.vehicleIds).toEqual([id['قديمة']]);
    expect(replaced.body.name).toBe('شاحنات الشمال');
  });

  test('deleting a group leaves the vehicles alone', async () => {
    await request(app.getHttpServer()).delete(`/groups/${id['group']}`).set(auth).expect(200);
    expect((await request(app.getHttpServer()).get('/groups').set(auth).expect(200)).body).toEqual([]);
    const rows = await list();
    expect(rows).toHaveLength(4);
    expect(rows.every((v: { groups: unknown[] }) => v.groups.length === 0)).toBe(true);
  });

  test('an unknown group id is a 404', async () => {
    await request(app.getHttpServer()).get('/groups/3f1a6f0e-0d3d-4f4f-9f0e-222222222222').set(auth).expect(404);
  });
});

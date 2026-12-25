import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { createTestPrisma } from './support/test-database';
import { sessionToken } from './session-token';

process.env.JWT_SECRET = 'test-secret-test-secret';
const run = process.env.DATABASE_URL ? describe : describe.skip;

/**
 * /drivers: the screen behind «السائقين».
 *
 * What this holds: only the name is required, an empty box is stored as nothing, the list searches and
 * filters by car, an edit replaces the whole list of cars, deleting a driver leaves the cars alone, and
 * a viewer may read the screen but may not change it.
 */
run('drivers', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let admin: { Authorization: string };
  let viewer: { Authorization: string };
  let carA = '';
  let carB = '';
  const DRIVER = 'سائق اختبار التكامل';

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const login = async (email: string) =>
    request(app.getHttpServer()).post('/auth/login').send({ email, password: 'pw-123456' });

  beforeAll(async () => {
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();

    await prisma.driver.deleteMany({ where: { name: DRIVER } });
    await prisma.user.deleteMany({ where: { email: { in: ['drivers-admin@awcit.test', 'drivers-viewer@awcit.test'] } } });
    await prisma.vehicle.deleteMany({ where: { name: { in: ['drivers car A', 'drivers car B'] } } });

    await prisma.user.create({ data: { email: 'drivers-admin@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'admin' } });
    await prisma.user.create({ data: { email: 'drivers-viewer@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'viewer' } });
    const [a, b] = await Promise.all([
      prisma.vehicle.create({ data: { name: 'drivers car A' } }),
      prisma.vehicle.create({ data: { name: 'drivers car B' } }),
    ]);
    carA = a.id; carB = b.id;

    admin = auth(sessionToken((await login('drivers-admin@awcit.test'))));
    viewer = auth(sessionToken((await login('drivers-viewer@awcit.test'))));
  });

  afterAll(async () => {
    await prisma.driver.deleteMany({ where: { name: { startsWith: DRIVER } } });
    await prisma.vehicle.deleteMany({ where: { id: { in: [carA, carB] } } });
    await prisma.user.deleteMany({ where: { email: { in: ['drivers-admin@awcit.test', 'drivers-viewer@awcit.test'] } } });
    await app.close();
  });

  it('refuses an empty name with the platform sentence', async () => {
    const res = await request(app.getHttpServer()).post('/drivers').set(admin).send({ name: '' }).expect(400);
    expect(JSON.stringify(res.body)).toContain('حقل الاسم مطلوب');
  });

  it('refuses a malformed email with the platform sentence', async () => {
    const res = await request(app.getHttpServer()).post('/drivers').set(admin).send({ name: DRIVER, email: 'abc' }).expect(400);
    expect(JSON.stringify(res.body)).toContain('يجب أن يكون عنوان بريد إلكتروني صالحًا');
  });

  it('creates a driver with only a name, and stores an empty box as nothing', async () => {
    const res = await request(app.getHttpServer())
      .post('/drivers').set(admin)
      .send({ name: DRIVER, rfid: '  ', phone: '', email: '', description: ' ' })
      .expect(201);
    expect(res.body.name).toBe(DRIVER);
    expect(res.body.rfid).toBeNull();
    expect(res.body.phone).toBeNull();
    expect(res.body.email).toBeNull();
    expect(res.body.description).toBeNull();
    expect(res.body.vehicles).toEqual([]);
    // «الجهاز الحالي» is empty: nothing writes it, because the platform's control for it is disabled.
    expect(res.body.currentVehicleName).toBeNull();
  });

  it('assigns the cars, lists them, and filters by one', async () => {
    const created = await request(app.getHttpServer())
      .post('/drivers').set(admin)
      .send({ name: `${DRIVER} cars`, rfid: 'CARD-1', vehicleIds: [carA, carB] })
      .expect(201);
    expect(created.body.vehicles.map((v: { name: string }) => v.name)).toEqual(['drivers car A', 'drivers car B']);

    const byCar = await request(app.getHttpServer()).get(`/drivers?vehicleIds=${carB}`).set(admin).expect(200);
    expect(byCar.body.rows.map((r: { id: string }) => r.id)).toContain(created.body.id);

    const bySearch = await request(app.getHttpServer()).get(`/drivers?q=CARD-1`).set(admin).expect(200);
    expect(bySearch.body.rows).toHaveLength(1);
  });

  it('replaces the whole list of cars on an edit', async () => {
    const created = await request(app.getHttpServer())
      .post('/drivers').set(admin).send({ name: `${DRIVER} edit`, vehicleIds: [carA, carB] }).expect(201);
    const edited = await request(app.getHttpServer())
      .patch(`/drivers/${created.body.id}`).set(admin)
      .send({ name: `${DRIVER} edit`, vehicleIds: [carB] })
      .expect(200);
    expect(edited.body.vehicles.map((v: { id: string }) => v.id)).toEqual([carB]);
  });

  it('refuses a car that does not exist instead of dropping it silently', async () => {
    await request(app.getHttpServer())
      .post('/drivers').set(admin)
      .send({ name: `${DRIVER} bad car`, vehicleIds: ['6f1b7a2e-3a1f-4a6d-9d0f-1b2c3d4e5f60'] })
      .expect(400);
  });

  it('deletes a driver and leaves the car in place', async () => {
    const created = await request(app.getHttpServer())
      .post('/drivers').set(admin).send({ name: `${DRIVER} delete`, vehicleIds: [carA] }).expect(201);
    await request(app.getHttpServer()).delete(`/drivers/${created.body.id}`).set(admin).expect(204);
    await request(app.getHttpServer()).get(`/drivers/${created.body.id}`).set(admin).expect(404);
    const car = await prisma.vehicle.findUnique({ where: { id: carA } });
    expect(car).not.toBeNull();
  });

  it('names the driver on the car it is assigned to, in the car and in the list', async () => {
    // A card has room for one name, so the join is checked on a car with exactly one driver.
    await prisma.driver.deleteMany({ where: { name: { startsWith: DRIVER } } });
    const created = await request(app.getHttpServer())
      .post('/drivers').set(admin)
      .send({ name: `${DRIVER} named`, rfid: 'CARD-9', vehicleIds: [carA] })
      .expect(201);

    const car = await request(app.getHttpServer()).get(`/vehicles/${carA}`).set(admin).expect(200);
    expect(car.body.driver).toEqual({ id: created.body.id, name: `${DRIVER} named`, rfid: 'CARD-9', phone: null, email: null });

    const rows = await request(app.getHttpServer()).get('/vehicles').set(admin).expect(200);
    const row = rows.body.find((v: { id: string }) => v.id === carA);
    expect(row?.driver?.name).toBe(`${DRIVER} named`);
    // The car nobody drives carries no driver at all, so the cards print their dash.
    expect(rows.body.find((v: { id: string }) => v.id === carB)?.driver).toBeNull();
  });

  it('lets a viewer read the screen and refuses every write', async () => {
    const list = await request(app.getHttpServer()).get('/drivers').set(viewer).expect(200);
    expect(Array.isArray(list.body.rows)).toBe(true);
    await request(app.getHttpServer()).post('/drivers').set(viewer).send({ name: DRIVER }).expect(403);
    await request(app.getHttpServer()).patch(`/drivers/${list.body.rows[0]?.id ?? '6f1b7a2e-3a1f-4a6d-9d0f-1b2c3d4e5f60'}`)
      .set(viewer).send({ name: DRIVER }).expect(403);
    await request(app.getHttpServer()).delete(`/drivers/${list.body.rows[0]?.id ?? '6f1b7a2e-3a1f-4a6d-9d0f-1b2c3d4e5f60'}`)
      .set(viewer).expect(403);
  });
});

import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { createTestPrisma } from './support/test-database';
import { sessionToken } from './session-token';

/**
 * One tracker, one car.
 *
 * The rule has to hold in three places at once - the column on the car, the device that answers to
 * the number, and the identifier history a device keeps - and it has to be refused as a 409 the
 * dashboard can print under the field, not as a database error. Deleting a car that something still
 * points at is the same kind of refusal, and says which thing.
 */
process.env.JWT_SECRET = 'test-secret-test-secret';
const run = process.env.DATABASE_URL ? describe : describe.skip;

run('one vehicle per IMEI', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let token = '';
  const IMEI = '356938035643809';
  const OTHER = '356938035643810';
  const auth = () => ({ Authorization: `Bearer ${token}` });

  const clean = async () => {
    await prisma.task.deleteMany({ where: { vehicle: { name: { startsWith: 'imei-test' } } } });
    await prisma.device.deleteMany({ where: { imei: { in: [IMEI, OTHER] } } });
    await prisma.vehicle.deleteMany({ where: { name: { startsWith: 'imei-test' } } });
  };

  beforeAll(async () => {
    await clean();
    await prisma.user.deleteMany({ where: { email: 'imei-admin@awcit.test' } });
    await prisma.user.create({ data: { email: 'imei-admin@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'admin' } });
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();
    const login = await request(app.getHttpServer()).post('/auth/login').send({ email: 'imei-admin@awcit.test', password: 'pw-123456' });
    token = sessionToken(login) as string;
  });

  afterAll(async () => {
    await clean();
    await prisma.user.deleteMany({ where: { email: 'imei-admin@awcit.test' } });
    await app.close();
    await prisma.$disconnect();
  });

  const create = (name: string, electronUnitId?: string) =>
    request(app.getHttpServer()).post('/vehicles').set(auth()).send({ name, ...(electronUnitId ? { electronUnitId } : {}) });

  test('a second vehicle cannot take a number another vehicle carries', async () => {
    const first = await create('imei-test a', IMEI).expect(201);
    const second = await create('imei-test b', IMEI);
    expect(second.status).toBe(409);
    expect(second.body.message).toBe('رقم الـIMEI مستخدم بالفعل على عربية أخرى');
    expect(await prisma.vehicle.count({ where: { name: 'imei-test b' } })).toBe(0);
    await prisma.vehicle.delete({ where: { id: first.body.id as string } });
  });

  test('editing a vehicle onto another vehicle’s number is refused, and its own number is not', async () => {
    const a = await create('imei-test c', IMEI).expect(201);
    const b = await create('imei-test d', OTHER).expect(201);
    const moved = await request(app.getHttpServer()).patch(`/vehicles/${b.body.id}`).set(auth()).send({ electronUnitId: IMEI });
    expect(moved.status).toBe(409);
    // Saving the same value on the row that already holds it is not a conflict.
    await request(app.getHttpServer()).patch(`/vehicles/${a.body.id}`).set(auth()).send({ electronUnitId: IMEI }).expect(200);
    await prisma.vehicle.deleteMany({ where: { id: { in: [a.body.id as string, b.body.id as string] } } });
  });

  test('an activated vehicle can be edited with its own number, and nobody else can take it', async () => {
    const own = await create('imei-test g', IMEI).expect(201);
    const other = await create('imei-test h', OTHER).expect(201);
    await prisma.device.create({
      data: { imei: IMEI, vehicleId: own.body.id as string, identifiers: { create: { type: 'imei', value: IMEI, normalized: IMEI, isPrimary: true } } },
    });
    const edit = (id: string) => request(app.getHttpServer()).patch(`/vehicles/${id}`).set(auth()).send({ name: 'imei-test g2', electronUnitId: IMEI });
    await edit(own.body.id as string).expect(200);
    await edit(other.body.id as string).expect(409);

    // The tracker's number stays taken for others even when the vehicle's own column no longer says it.
    await prisma.vehicle.update({ where: { id: own.body.id as string }, data: { electronUnitId: null } });
    await edit(other.body.id as string).expect(409);
    await edit(own.body.id as string).expect(200);
    await clean();
  });

  test('a number a registered device answers to cannot become a vehicle’s', async () => {
    const vehicle = await create('imei-test e').expect(201);
    await prisma.device.create({ data: { imei: IMEI, vehicleId: vehicle.body.id as string } });
    const second = await create('imei-test f', IMEI);
    expect(second.status).toBe(409);
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.delete({ where: { id: vehicle.body.id as string } });
  });

  test('a car that still has a device, or tasks, is not deleted and says why', async () => {
    const withDevice = await create('imei-test g').expect(201);
    await prisma.device.create({ data: { imei: OTHER, vehicleId: withDevice.body.id as string } });
    const refused = await request(app.getHttpServer()).delete(`/vehicles/${withDevice.body.id}`).set(auth());
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe('لا يمكن حذف العربية لوجود جهاز مرتبط بها — افصل الجهاز أولًا.');
    await prisma.device.deleteMany({ where: { imei: OTHER } });

    const withTask = await create('imei-test h').expect(201);
    await prisma.task.create({ data: { vehicleId: withTask.body.id as string, title: 'task on a car', pickupAddress: 'somewhere' } });
    const refusedTask = await request(app.getHttpServer()).delete(`/vehicles/${withTask.body.id}`).set(auth());
    expect(refusedTask.status).toBe(409);
    expect(refusedTask.body.message).toBe('لا يمكن حذف العربية لوجود مهام مرتبطة بها — احذف المهام أو انقلها أولًا.');

    // With the task gone the car goes, so the refusal was the only thing in the way.
    await prisma.task.deleteMany({ where: { vehicleId: withTask.body.id as string } });
    await request(app.getHttpServer()).delete(`/vehicles/${withTask.body.id}`).set(auth()).expect(200);
    await prisma.vehicle.delete({ where: { id: withDevice.body.id as string } });
  });
});

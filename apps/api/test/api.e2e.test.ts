import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { PrismaClient } from '@awcit/db';

process.env.JWT_SECRET = 'test-secret-test-secret';
const run = process.env.DATABASE_URL ? describe : describe.skip;

run('api end to end', () => {
  const prisma = new PrismaClient();
  let app: INestApplication;
  let token = '';

  beforeAll(async () => {
    await prisma.alert.deleteMany(); await prisma.device.deleteMany(); await prisma.vehicle.deleteMany(); await prisma.user.deleteMany();
    await prisma.user.create({ data: { email: 'admin@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'admin' } });
    await prisma.user.create({ data: { email: 'viewer@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'viewer' } });
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();
  });
  afterAll(async () => { await app.close(); await prisma.$disconnect(); });

  const login = async (email: string, password = 'pw-123456') =>
    request(app.getHttpServer()).post('/auth/login').send({ email, password });

  test('health is public, vehicles need a token', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
    await request(app.getHttpServer()).get('/vehicles').expect(401);
  });

  test('wrong password is rejected, right one gives a token', async () => {
    await login('admin@awcit.test', 'nope').then((r) => expect(r.status).toBe(401));
    const r = await login('admin@awcit.test');
    expect(r.status).toBe(201);
    token = r.body.token;
  });

  test('admin creates a vehicle and device, list shows status offline', async () => {
    const auth = { Authorization: `Bearer ${token}` };
    const v = await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name: 'شاحنة 1', plate: 'ABC', speedLimitKmh: 90 }).expect(201);
    await request(app.getHttpServer()).post('/devices').set(auth).send({ imei: '356307042441013', vehicleId: v.body.id }).expect(201);
    await request(app.getHttpServer()).post('/devices').set(auth).send({ imei: '123' }).expect(400);
    const list = await request(app.getHttpServer()).get('/vehicles').set(auth).expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].status).toBe('offline');
  });

  test('viewer can read but not create', async () => {
    const t = (await login('viewer@awcit.test')).body.token;
    const auth = { Authorization: `Bearer ${t}` };
    await request(app.getHttpServer()).get('/vehicles').set(auth).expect(200);
    await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name: 'x' }).expect(401);
    await request(app.getHttpServer()).get('/devices').set(auth).expect(401);
  });
});

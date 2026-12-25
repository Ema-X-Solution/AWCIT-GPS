import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { sessionToken } from './session-token';

// Read once, when the config module loads, so it is set before anything imports it.
process.env.JWT_SECRET = 'test-secret-test-secret';
process.env.API_ALLOWED_ORIGINS = 'http://dashboard.test:3110';
const run = process.env.DATABASE_URL ? describe : describe.skip;

/**
 * A cookie rides along on any request the browser makes, so a write that carries no bearer has to
 * come from this site. Two rules, both measured here:
 *
 *  - the request's own host is always allowed, whatever the origin says;
 *  - a deployment whose proxy rewrites Host names its dashboard's origin, and only that origin is
 *    added. Anything else is refused, which is the whole point of the check.
 */
run('cookie writes and the origin they come from', () => {
  const prisma: PrismaClient = createTestPrisma();
  let app: INestApplication;
  let cookie: string;
  let token: string;
  const IMEI = '869300000000950';

  const write = (origin: string) =>
    request(app.getHttpServer())
      .post('/devices')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({ imei: IMEI, protocol: 'gt06' });

  beforeAll(async () => {
    await prisma.deviceIdentifier.deleteMany({ where: { device: { imei: IMEI } } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.user.deleteMany({ where: { email: 'origin@awcit.test' } });
    await prisma.user.create({ data: { email: 'origin@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'admin' } });

    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();

    const login = await request(app.getHttpServer()).post('/auth/login').send({ email: 'origin@awcit.test', password: 'pw-123456' });
    token = sessionToken(login) as string;
    const setCookie = login.headers['set-cookie'];
    cookie = (Array.isArray(setCookie) ? setCookie[0] : setCookie ?? '').split(';')[0];
  });

  afterAll(async () => {
    await prisma.deviceIdentifier.deleteMany({ where: { device: { imei: IMEI } } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.user.deleteMany({ where: { email: 'origin@awcit.test' } });
    await prisma.$disconnect();
    await app?.close();
  });

  it('refuses a cookie write from an origin the deployment did not name', async () => {
    const res = await write('http://evil.test').expect(403);
    expect(res.body.message).toBe('Cross-origin write refused');
    expect(await prisma.device.findFirst({ where: { imei: IMEI } })).toBeNull();
  });

  it('accepts a cookie write from the origin the deployment named', async () => {
    // The dashboard's own /api rewrite reaches the api with its own host, so the named origin is the
    // only thing that can make this request same-site.
    await write('http://dashboard.test:3110').expect(201);
    expect(await prisma.device.findFirst({ where: { imei: IMEI } })).not.toBeNull();
  });

  it('accepts a cookie write that carries this host as its origin', async () => {
    await prisma.deviceIdentifier.deleteMany({ where: { device: { imei: IMEI } } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    // Host and Origin agreeing is the rule that needs no configuration at all.
    await request(app.getHttpServer())
      .post('/devices')
      .set('Cookie', cookie)
      .set('Host', 'api.awcit.test')
      .set('Origin', 'http://api.awcit.test')
      .send({ imei: IMEI, protocol: 'gt06' })
      .expect(201);
  });

  it('does not apply the origin rule to a bearer write', async () => {
    await prisma.deviceIdentifier.deleteMany({ where: { device: { imei: IMEI } } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    // A bearer token is not sent by the browser on its own, so there is no cross-site write to stop.
    await request(app.getHttpServer())
      .post('/devices')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', 'http://evil.test')
      .send({ imei: IMEI, protocol: 'gt06' })
      .expect(201);
  });
});

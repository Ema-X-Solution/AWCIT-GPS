import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { sessionToken } from './session-token';

process.env.JWT_SECRET = 'test-secret-test-secret';
process.env.ESRI_API_KEY = 'test-esri-key';
const run = process.env.DATABASE_URL ? describe : describe.skip;

/** The map key is for signed-in sessions only: the web route that answered anyone is gone. */
run('map config', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let auth: { Authorization: string };

  beforeAll(async () => {
    await prisma.user.deleteMany();
    await prisma.user.create({
      data: { email: 'map-viewer@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'viewer' },
    });

    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();

    const token = sessionToken((
      await request(app.getHttpServer()).post('/auth/login').send({ email: 'map-viewer@awcit.test', password: 'pw-123456' })
    )) as string;
    auth = { Authorization: `Bearer ${token}` };
  });

  afterAll(async () => {
    await prisma.user.deleteMany();
    await app?.close();
    await prisma.$disconnect();
  });

  it('refuses an anonymous visitor', async () => {
    await request(app.getHttpServer()).get('/map/config').expect(401);
  });

  it('gives the key to a signed-in session and does not cache it', async () => {
    const res = await request(app.getHttpServer()).get('/map/config').set(auth).expect(200);
    expect(res.body).toEqual({ esriKey: 'test-esri-key' });
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

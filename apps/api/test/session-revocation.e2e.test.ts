import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { WsAdapter } from '@nestjs/platform-ws';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import request from 'supertest';
import { WebSocket } from 'ws';
import { hashPassword } from '@awcit/core';
import { createTestPrisma } from './support/test-database';
import { sessionToken } from './session-token';

process.env.JWT_SECRET = 'test-secret-test-secret';

const run = process.env.DATABASE_URL ? describe : describe.skip;

run('ending a session', () => {
  const prisma = createTestPrisma();
  const tag = randomUUID().slice(0, 8);
  const OLD = 'old-password-1';
  const NEW = 'new-password-2';
  let app: INestApplication;
  let passwordHash = '';
  let count = 0;

  const server = () => app.getHttpServer();
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const account = async (role: 'admin' | 'viewer' = 'viewer') =>
    prisma.user.create({ data: { email: `session-${++count}-${tag}@awcit.test`, passwordHash, role } });
  const signIn = (email: string, password = OLD) => request(server()).post('/auth/login').send({ email, password });
  const token = async (email: string, password = OLD): Promise<string> => sessionToken((await signIn(email, password).expect(201)));
  const me = (value: string, status: number) => request(server()).get('/auth/me').set(as(value)).expect(status);

  beforeAll(async () => {
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.listen(0, '127.0.0.1');
    passwordHash = await hashPassword(OLD);
  }, 60_000);

  afterAll(async () => {
    await prisma.vehicle.deleteMany({ where: { name: `session ${tag}` } });
    await prisma.user.deleteMany({ where: { email: { contains: tag } } });
    await app?.close();
    await prisma.$disconnect();
  });

  it('signing out ends that session, and only that one', async () => {
    const user = await account();
    const [here, elsewhere] = [await token(user.email), await token(user.email)];
    await request(server()).post('/auth/logout').set('Cookie', `awcit_session=${here}`).expect(200);
    await me(here, 401);
    await me(elsewhere, 200);
    // Signing in again at once is a new session, not the one that just ended.
    await me(await token(user.email), 200);
    // The table holds a hash, never something that could be used to sign in.
    const rows = await prisma.revokedSession.findMany({ where: { userId: user.id } });
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(here);
  });

  it('signing out answers without a session, with a broken one, and for a deleted account', async () => {
    const user = await account();
    const orphan = await token(user.email);
    await prisma.user.delete({ where: { id: user.id } });
    await request(server()).post('/auth/logout').expect(200);
    await request(server()).post('/auth/logout').set('Cookie', 'awcit_session=garbage').expect(200);
    await request(server()).post('/auth/logout').set(as(orphan)).expect(200);
  });

  it('a password change ends every session and keeps the browser that asked signed in', async () => {
    const user = await account();
    const [here, elsewhere] = [await token(user.email), await token(user.email)];
    const res = await request(server()).post('/auth/password').set(as(here))
      .send({ currentPassword: OLD, newPassword: NEW }).expect(201);
    await me(here, 401);
    await me(elsewhere, 401);
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('awcit_session='))!;
    await request(server()).get('/auth/me').set('Cookie', cookie.split(';')[0]).expect(200);
    await signIn(user.email, OLD).expect(401);
    await signIn(user.email, NEW).expect(201);
  });

  it('refuses a wrong, short or unchanged password without signing the account out', async () => {
    const user = await account();
    const session = await token(user.email);
    const change = (currentPassword: string, newPassword: string) =>
      request(server()).post('/auth/password').set(as(session)).send({ currentPassword, newPassword });
    await change('nope', NEW).expect(400);
    await change(OLD, 'short').expect(400);
    await change(OLD, OLD).expect(400);
    await me(session, 200);
    const guesses = await Promise.all(Array.from({ length: 15 }, () => change('nope', NEW)));
    expect(guesses.some((r) => r.status === 429)).toBe(true);
    await request(server()).post('/auth/password').send({ currentPassword: OLD, newPassword: NEW }).expect(401);
  });

  it('an admin resets another account, which signs it out; nobody else can', async () => {
    const [admin, user] = [await account('admin'), await account()];
    const [adminToken, userToken] = [await token(admin.email), await token(user.email)];
    const reset = (id: string, by: string, password = NEW) =>
      request(server()).put(`/users/${id}/password`).set(as(by)).send({ password });
    await reset(admin.id, userToken).expect(403);
    await reset(admin.id, adminToken).expect(400);
    await reset(randomUUID(), adminToken).expect(404);
    await reset(user.id, adminToken, 'short').expect(400);
    await reset(user.id, adminToken).expect(204);
    await me(userToken, 401);
    await token(user.email, NEW);
  });

  it('an open socket stops hearing as soon as its session ends', async () => {
    const user = await account();
    const vehicle = await prisma.vehicle.create({
      data: { name: `session ${tag}`, access: { create: { userId: user.id } } },
    });
    const url = `${(await app.getUrl()).replace('http:', 'ws:')}/ws`;
    const open = async () => {
      const session = await token(user.email);
      const { ticket } = (await request(server()).get('/auth/ws-ticket').set(as(session)).expect(200)).body;
      const heard: string[] = [];
      const socket = new WebSocket(`${url}?token=${ticket}`);
      socket.on('message', (data) => heard.push(String(data)));
      await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
      return { session, heard, socket };
    };
    const [first, second] = [await open(), await open()];
    await delay(300);
    const push = async () => { await prisma.$executeRaw`SELECT pg_notify('vehicle_updated', ${vehicle.id})`; await delay(700); };
    try {
      await push();
      expect([first.heard.length, second.heard.length]).toEqual([1, 1]);
      await request(server()).post('/auth/logout').set(as(first.session)).expect(200);
      await push();
      expect([first.heard.length, second.heard.length]).toEqual([1, 2]);
      await prisma.user.update({ where: { id: user.id }, data: { sessionVersion: { increment: 1 } } });
      await push();
      expect([first.heard.length, second.heard.length]).toEqual([1, 2]);
    } finally {
      first.socket.terminate();
      second.socket.terminate();
    }
  });

  it('a session signed before versions existed still works', async () => {
    const { JwtService } = await import('@nestjs/jwt');
    const user = await account();
    await me(await app.get(JwtService).signAsync({ sub: user.id, role: user.role }), 200);
  });
});

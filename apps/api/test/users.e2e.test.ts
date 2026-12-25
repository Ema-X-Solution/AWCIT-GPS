import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword, verifyPassword } from '@awcit/core';
import { createTestPrisma } from './support/test-database';
import { sessionToken } from './session-token';

process.env.JWT_SECRET = 'test-secret-test-secret';
const run = process.env.DATABASE_URL ? describe : describe.skip;

/**
 * Creating an account and changing a role, end to end.
 *
 * Before this there was no way to add a second account from the product: POST /users answered 404 and
 * the auth module has no register route, so a new customer meant editing the database by hand.
 */
run('accounts', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let admin: { Authorization: string };
  let viewer: { Authorization: string };
  let viewerId = '';

  const post = (path: string, body: object, as = admin) => request(app.getHttpServer()).post(path).set(as).send(body);
  const patch = (path: string, body: object, as = admin) => request(app.getHttpServer()).patch(path).set(as).send(body);

  beforeAll(async () => {
    await prisma.userPreference.deleteMany();
    await prisma.alert.deleteMany();
    await prisma.device.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.user.deleteMany();
    await prisma.user.create({ data: { email: 'admin@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'admin' } });

    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();

    const login = async (email: string) =>
      sessionToken((await request(app.getHttpServer()).post('/auth/login').send({ email, password: 'pw-123456' }))) as string;
    admin = { Authorization: `Bearer ${await login('admin@awcit.test')}` };
  });

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
  });

  it('creates an account whose password actually signs in', async () => {
    const created = await post('/users', { email: 'New.Customer@Example.com ', password: 'pw-123456', role: 'viewer' }).expect(201);
    expect(created.body.email).toBe('new.customer@example.com');
    expect(created.body.role).toBe('viewer');
    expect(created.body).not.toHaveProperty('passwordHash');
    viewerId = created.body.id;

    const stored = await prisma.user.findUniqueOrThrow({ where: { id: viewerId } });
    expect(await verifyPassword('pw-123456', stored.passwordHash)).toBe(true);

    const signedIn = await request(app.getHttpServer()).post('/auth/login')
      .send({ email: 'new.customer@example.com', password: 'pw-123456' }).expect(201);
    viewer = { Authorization: `Bearer ${sessionToken(signedIn)}` };
    expect(signedIn.body.user.role).toBe('viewer');
  });

  it('refuses a second account on the same address, and a short password', async () => {
    await post('/users', { email: 'new.customer@example.com', password: 'pw-123456', role: 'viewer' }).expect(409);
    await post('/users', { email: 'short@example.com', password: 'short', role: 'viewer' }).expect(400);
    await post('/users', { email: 'role@example.com', password: 'pw-123456', role: 'owner' }).expect(400);
  });

  it('is admin only: a viewer cannot list or create accounts', async () => {
    await request(app.getHttpServer()).get('/users').set(viewer).expect(403);
    await post('/users', { email: 'sneaky@example.com', password: 'pw-123456', role: 'admin' }, viewer).expect(403);
  });

  it('changes a role, and the change takes effect on the next request', async () => {
    const updated = await patch(`/users/${viewerId}/role`, { role: 'admin' }).expect(200);
    expect(updated.body.role).toBe('admin');
    // The token carries the role it was signed with, so the same session is still a viewer: the change
    // applies to the account, not to a session already open. A fresh sign-in sees the new role.
    const again = await request(app.getHttpServer()).post('/auth/login')
      .send({ email: 'new.customer@example.com', password: 'pw-123456' }).expect(201);
    expect(again.body.user.role).toBe('admin');
  });

  it('refuses to demote the last admin', async () => {
    // Two admins exist now; demote the other one, then the last one is refused.
    const adminRow = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@awcit.test' } });
    await patch(`/users/${viewerId}/role`, { role: 'viewer' }).expect(200);
    await patch(`/users/${adminRow.id}/role`, { role: 'viewer' }).expect(400);
    const still = await prisma.user.findUniqueOrThrow({ where: { id: adminRow.id } });
    expect(still.role).toBe('admin');
  });

  it('cannot be raced into leaving no admin at all', async () => {
    // Two admins, two demotions fired at once. Counting and then updating would let both read "two
    // admins" and both proceed, leaving a fleet nobody can administer.
    await patch(`/users/${viewerId}/role`, { role: 'admin' }).expect(200);
    const rows = (await request(app.getHttpServer()).get('/users').set(admin).expect(200)).body as Array<{ id: string; role: string }>;
    const admins = rows.filter((r) => r.role === 'admin');
    expect(admins.length).toBe(2);

    const results = await Promise.all(admins.map((a) => patch(`/users/${a.id}/role`, { role: 'viewer' })));
    const accepted = results.filter((r) => r.status === 200);
    const refused = results.filter((r) => r.status !== 200);
    expect(accepted.length).toBe(1);
    // 400 when the other request got there first and the count refused it; 403 when the account whose
    // token made the second request had just been demoted by the first. Either way one admin is left.
    expect([400, 403]).toContain(refused[0]?.status);

    const left = await prisma.user.count({ where: { role: 'admin' } });
    expect(left).toBe(1);
    // Sign in again as whichever account still administers, for the tests that follow.
    const survivor = await prisma.user.findFirstOrThrow({ where: { role: 'admin' } });
    const again = await request(app.getHttpServer()).post('/auth/login')
      .send({ email: survivor.email, password: 'pw-123456' }).expect(201);
    admin = { Authorization: `Bearer ${sessionToken(again)}` };
  });

  it('lists every account with its role and vehicle count', async () => {
    const rows = (await request(app.getHttpServer()).get('/users').set(admin).expect(200)).body;
    expect(rows.map((r: { email: string }) => r.email).sort()).toEqual(['admin@awcit.test', 'new.customer@example.com']);
    for (const row of rows) {
      expect(row).toHaveProperty('role');
      expect(row).toHaveProperty('vehicles');
      expect(row).not.toHaveProperty('passwordHash');
    }
  });
});

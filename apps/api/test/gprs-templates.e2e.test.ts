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
 * /commands/templates: the saved command texts.
 *
 * What this holds: a template is created with or without a title, the device set is replaced whole on an
 * edit, a `devices` template with nothing chosen is refused, deleting takes the device rows with it, and a
 * viewer may read the list but not change it.
 */
run('gprs templates', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let admin: { Authorization: string };
  let viewer: { Authorization: string };
  let deviceA = '';
  let deviceB = '';
  const EMAILS = ['templates-admin@awcit.test', 'templates-viewer@awcit.test'];
  const IMEIS = ['356938035643101', '356938035643102'];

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

    await prisma.gprsTemplate.deleteMany({ where: { message: { startsWith: 'template test' } } });
    await prisma.user.deleteMany({ where: { email: { in: EMAILS } } });
    await prisma.device.deleteMany({ where: { imei: { in: IMEIS } } });
    await prisma.user.create({ data: { email: EMAILS[0], passwordHash: await hashPassword('pw-123456'), role: 'admin' } });
    await prisma.user.create({ data: { email: EMAILS[1], passwordHash: await hashPassword('pw-123456'), role: 'viewer' } });
    const [a, b] = await Promise.all([
      prisma.device.create({ data: { imei: IMEIS[0], route: 'gateway' } }),
      prisma.device.create({ data: { imei: IMEIS[1], route: 'gateway' } }),
    ]);
    deviceA = a.id; deviceB = b.id;
    admin = auth(sessionToken((await login(EMAILS[0]))));
    viewer = auth(sessionToken((await login(EMAILS[1]))));
  });

  afterAll(async () => {
    await prisma.gprsTemplate.deleteMany({ where: { message: { startsWith: 'template test' } } });
    await prisma.device.deleteMany({ where: { imei: { in: IMEIS } } });
    await prisma.user.deleteMany({ where: { email: { in: EMAILS } } });
    await app.close();
  });

  it('creates a template for the whole fleet, with no title', async () => {
    const res = await request(app.getHttpServer()).post('/commands/templates').set(admin)
      .send({ scope: 'all', message: 'template test getinfo' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ scope: 'all', title: null, message: 'template test getinfo', deviceIds: [] });
    expect(res.body.createdByEmail).toBe(EMAILS[0]);
  });

  it('creates one for named devices, and keeps the set', async () => {
    const res = await request(app.getHttpServer()).post('/commands/templates').set(admin)
      .send({ title: 'template test two cars', scope: 'devices', message: 'template test camreq:1,3', deviceIds: [deviceA, deviceB] });
    expect(res.status).toBe(201);
    expect(res.body.deviceIds.sort()).toEqual([deviceA, deviceB].sort());
  });

  it('refuses a devices template with nothing chosen', async () => {
    const res = await request(app.getHttpServer()).post('/commands/templates').set(admin)
      .send({ scope: 'devices', message: 'template test nobody', deviceIds: [] });
    expect(res.status).toBe(400);
  });

  it('replaces the whole device set on an edit', async () => {
    const created = await request(app.getHttpServer()).post('/commands/templates').set(admin)
      .send({ scope: 'devices', message: 'template test edit', deviceIds: [deviceA, deviceB] });
    const res = await request(app.getHttpServer()).patch(`/commands/templates/${created.body.id}`).set(admin)
      .send({ scope: 'devices', message: 'template test edited', deviceIds: [deviceB] });
    expect(res.status).toBe(200);
    expect(res.body.deviceIds).toEqual([deviceB]);
  });

  it('lists newest first and searches the message', async () => {
    const res = await request(app.getHttpServer()).get('/commands/templates?q=template%20test&limit=50').set(admin);
    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThan(0);
    const times = res.body.rows.map((r: any) => new Date(r.createdAt).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('deletes the template and its device rows', async () => {
    const created = await request(app.getHttpServer()).post('/commands/templates').set(admin)
      .send({ scope: 'devices', message: 'template test delete', deviceIds: [deviceA] });
    const id = created.body.id;
    expect((await request(app.getHttpServer()).delete(`/commands/templates/${id}`).set(admin)).status).toBe(204);
    expect(await prisma.gprsTemplateDevice.count({ where: { templateId: id } })).toBe(0);
  });

  it('lets a viewer read the list but not create one', async () => {
    expect((await request(app.getHttpServer()).get('/commands/templates').set(viewer)).status).toBe(200);
    const refused = await request(app.getHttpServer()).post('/commands/templates').set(viewer)
      .send({ scope: 'all', message: 'template test viewer' });
    expect(refused.status).toBe(403);
  });
});

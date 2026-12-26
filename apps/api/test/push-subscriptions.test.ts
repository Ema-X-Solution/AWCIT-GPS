import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { createTestPrisma } from './support/test-database';
// Type only: importing the class here would load the api config before the env is set.
import type { PushService } from '../src/push/push.service';

process.env.JWT_SECRET = 'test-secret-test-secret';

const run = process.env.DATABASE_URL ? describe : describe.skip;

/**
 * Notifications, unconfigured: the deployment nobody has set up yet.
 *
 * What this holds: that a browser can register and switch off its own installations, that one
 * endpoint belongs to one account at a time, and that with no key pair the feature reports itself
 * off and a send does nothing at all - not a request, not an error, not a log line per alert.
 */
run('push subscriptions', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let push: PushService;
  let admin: { Authorization: string };
  let other: { Authorization: string };
  const EMAILS = ['push-admin@awcit.test', 'push-other@awcit.test'];
  const PASSWORD = 'pw-123456';
  const FCM_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/reg-token-1';
  /** The two keys a browser always sends with its endpoint. */
  const KEYS = { p256dh: 'pkey', auth: 'asecret' };
  const MOZ_ENDPOINT = 'https://updates.push.services.mozilla.com/wpush/v2/reg-2';

  beforeAll(async () => {
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();
    const { PushService: PushServiceClass } = await import('../src/push/push.service');
    push = app.get(PushServiceClass);

    await prisma.pushSubscription.deleteMany({ where: { endpoint: { in: [FCM_ENDPOINT, MOZ_ENDPOINT] } } });
    await prisma.user.deleteMany({ where: { email: { in: EMAILS } } });
    const hash = await hashPassword(PASSWORD);
    await prisma.user.create({ data: { email: EMAILS[0], passwordHash: hash, role: 'admin' } });
    await prisma.user.create({ data: { email: EMAILS[1], passwordHash: hash, role: 'viewer' } });
    const login = async (email: string) =>
      (await request(app.getHttpServer()).post('/auth/login').send({ email, password: PASSWORD })).body.token as string;
    admin = { Authorization: `Bearer ${await login(EMAILS[0])}` };
    other = { Authorization: `Bearer ${await login(EMAILS[1])}` };
  });

  afterAll(async () => {
    await prisma.pushSubscription.deleteMany({ where: { endpoint: { in: [FCM_ENDPOINT, MOZ_ENDPOINT] } } });
    await prisma.user.deleteMany({ where: { email: { in: EMAILS } } });
    await app?.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.pushSubscription.deleteMany({ where: { endpoint: { in: [FCM_ENDPOINT, MOZ_ENDPOINT] } } });
  });

  it('reports itself off when no key pair is configured', async () => {
    const res = await request(app.getHttpServer()).get('/push/config').set(admin).expect(200);
    expect(res.body).toEqual({ enabled: false, publicKey: null });
    expect(push.enabled).toBe(false);
  });

  it('keeps a registration, and never files a browser token as an FCM one', async () => {
    const res = await request(app.getHttpServer())
      .post('/push/subscriptions')
      .set(admin)
      .set('user-agent', 'Mozilla/5.0 (test)')
      .send({ endpoint: FCM_ENDPOINT, keys: KEYS })
      .expect(201);
    expect(res.body.enabled).toBe(true);
    const row = await prisma.pushSubscription.findUnique({ where: { endpoint: FCM_ENDPOINT } });
    // The tail of a Chrome endpoint is not an FCM registration token for our project, so it is not
    // filed as one: a browser row is delivered over the standard transport, never through FCM.
    expect(row?.token).toBeNull();
    expect(row?.p256dh).toBe('pkey');
    expect(row?.auth).toBe('asecret');
    expect(row?.platform).toBe('web');
    expect(row?.userAgent).toBe('Mozilla/5.0 (test)');
    expect(row?.enabled).toBe(true);
  });

  it('lists only the caller its own installations', async () => {
    await request(app.getHttpServer()).post('/push/subscriptions').set(admin).send({ endpoint: FCM_ENDPOINT, keys: KEYS }).expect(201);
    const mine = await request(app.getHttpServer()).get('/push/subscriptions').set(admin).expect(200);
    expect(mine.body.rows).toHaveLength(1);
    expect(mine.body.rows[0].endpoint).toBe(FCM_ENDPOINT);
    expect(mine.body.rows[0].p256dh).toBeUndefined();
    expect(mine.body.rows[0].auth).toBeUndefined();
    expect(mine.body.rows[0].token).toBeUndefined();
    const theirs = await request(app.getHttpServer()).get('/push/subscriptions').set(other).expect(200);
    expect(theirs.body.rows).toHaveLength(0);
  });

  it('moves one endpoint to the account that registered it last, without a second row', async () => {
    await request(app.getHttpServer()).post('/push/subscriptions').set(admin).send({ endpoint: MOZ_ENDPOINT, keys: KEYS }).expect(201);
    await request(app.getHttpServer()).post('/push/subscriptions').set(other).send({ endpoint: MOZ_ENDPOINT, keys: KEYS }).expect(201);
    const rows = await prisma.pushSubscription.findMany({ where: { endpoint: MOZ_ENDPOINT }, include: { user: { select: { email: true } } } });
    expect(rows).toHaveLength(1);
    expect(rows[0].user.email).toBe(EMAILS[1]);
  });

  it('switches one off, and cannot be pointed at another account\'s row', async () => {
    const made = await request(app.getHttpServer()).post('/push/subscriptions').set(admin).send({ endpoint: FCM_ENDPOINT, keys: KEYS }).expect(201);
    await request(app.getHttpServer()).delete(`/push/subscriptions/${made.body.id}`).set(other).expect(404);
    await request(app.getHttpServer()).delete(`/push/subscriptions/${made.body.id}`).set(admin).expect(200);
    const row = await prisma.pushSubscription.findUnique({ where: { endpoint: FCM_ENDPOINT } });
    expect(row?.enabled).toBe(false);
  });

  it('refuses an endpoint that is not an https address', async () => {
    await request(app.getHttpServer()).post('/push/subscriptions').set(admin).send({ endpoint: 'http://fcm.test/x', keys: KEYS }).expect(400);
    await request(app.getHttpServer()).post('/push/subscriptions').set(admin).send({}).expect(400);
  });

  it('refuses a browser registration that carries no keys', async () => {
    await request(app.getHttpServer()).post('/push/subscriptions').set(admin).send({ endpoint: FCM_ENDPOINT }).expect(400);
  });

  it('refuses an app registration, which only an app may make', async () => {
    const res = await request(app.getHttpServer())
      .post('/push/subscriptions')
      .set(admin)
      .send({ endpoint: FCM_ENDPOINT, keys: KEYS, platform: 'android' })
      .expect(400);
    expect(String(res.body.message)).toContain('app installation');
    expect(await prisma.pushSubscription.count({ where: { endpoint: FCM_ENDPOINT } })).toBe(0);
  });

  it('sends nothing at all while unconfigured', async () => {
    const calls: string[] = [];
    const realFetch = global.fetch;
    global.fetch = (async (input: unknown) => {
      calls.push(String(input));
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    try {
      const tally = await push.sendAlert('11111111-1111-4111-8111-111111111111');
      expect(tally).toEqual({ sent: 0, gone: 0, failed: 0, skipped: 'unconfigured' });
      expect(calls).toHaveLength(0);
    } finally {
      global.fetch = realFetch;
    }
  });
});

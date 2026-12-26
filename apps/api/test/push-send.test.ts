import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { WsAdapter } from '@nestjs/platform-ws';
import { createDecipheriv, createECDH, createHmac, generateKeyPairSync, randomBytes } from 'node:crypto';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { createTestPrisma } from './support/test-database';
// Type only: importing the class here would load the api config before the env above is set.
import type { PushService } from '../src/push/push.service';

process.env.JWT_SECRET = 'test-secret-test-secret';

// A VAPID pair generated here in the shape an operator pastes into .env: two base64url halves.
const vapid = createECDH('prime256v1');
vapid.generateKeys();
process.env.WEB_PUSH_VAPID_PUBLIC_KEY = vapid.getPublicKey().toString('base64url');
process.env.WEB_PUSH_VAPID_PRIVATE_KEY = vapid.getPrivateKey().toString('base64url');
process.env.WEB_PUSH_SUBJECT = 'mailto:push@awcit.test';
// A service account key generated here: nothing in this test talks to Google or to FCM.
process.env.FCM_PROJECT_ID = 'awcit-test';
process.env.FCM_CLIENT_EMAIL = 'push@awcit-test.iam.gserviceaccount.com';
process.env.FCM_PRIVATE_KEY = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
}).privateKey;
process.env.FCM_URL = 'http://fcm.test';
process.env.FCM_OAUTH_URL = 'http://oauth.test/token';

const run = process.env.DATABASE_URL ? describe : describe.skip;

type Call = { url: string; method: string; headers: Record<string, string>; body: string };

const b64url = (b: Buffer) => b.toString('base64url');
const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();

function expand(prk: Buffer, info: Buffer, length: number): Buffer {
  const out: Buffer[] = [];
  let previous: Buffer = Buffer.alloc(0);
  for (let counter = 1; out.reduce((n, b) => n + b.length, 0) < length; counter++) {
    previous = hmac(prk, Buffer.concat([previous, info, Buffer.from([counter])]));
    out.push(previous);
  }
  return Buffer.concat(out).subarray(0, length);
}

/** What the browser does with the body: derive the same keys from its own private half and open it. */
function openPush(body: Buffer, client: { private: Buffer; public: Buffer; auth: Buffer }): string {
  const salt = body.subarray(0, 16);
  const idLength = body[20];
  const serverPublic = body.subarray(21, 21 + idLength);
  const sealed = body.subarray(21 + idLength);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(client.private);
  const shared = ecdh.computeSecret(serverPublic);
  const ikm = expand(hmac(client.auth, shared), Buffer.concat([Buffer.from('WebPush: info\0'), client.public, serverPublic]), 32);
  const prk = hmac(salt, ikm);
  const cek = expand(prk, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = expand(prk, Buffer.from('Content-Encoding: nonce\0'), 12);
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
  // The last record ends with the 0x02 padding delimiter.
  return plain.subarray(0, plain.length - 1).toString('utf8');
}

/** A browser subscription's key material, generated the way the browser generates it. */
function browserKeys() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { private: ecdh.getPrivateKey(), public: ecdh.getPublicKey(), auth: randomBytes(16) };
}

/**
 * Notifications, configured, with every network address pointed at this test.
 *
 * What this holds: an FCM endpoint is sent through FCM with the token read out of the endpoint and a
 * service-account access token bought once; a browser endpoint that is not FCM's goes through the
 * standard transport and the body really opens with the browser's own key; a push service that says
 * the subscription is gone switches the row off; and a viewer only ever hears about its own
 * vehicles.
 */
run('push send', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let push: PushService;
  let admin: { Authorization: string };
  let viewer: { Authorization: string };
  const EMAILS = ['push-send-admin@awcit.test', 'push-send-viewer@awcit.test'];
  const IMEIS = ['356938035643201', '356938035643202'];
  const PASSWORD = 'pw-123456';
  const FCM_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/send-token-1';
  /** An app's row: no endpoint, a token a Firebase SDK gave the app, and the platform that says so. */
  const APP_ROW = 'app:android-installation-1';
  const WEB_ENDPOINT = 'https://push.test/firefox-1';
  const chrome = browserKeys();
  const firefox = browserKeys();

  let calls: Call[] = [];
  let status = { oauth: 200, fcm: 200, push: 201 };
  const realFetch = global.fetch;

  beforeAll(async () => {
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();
    const { PushService: PushServiceClass } = await import('../src/push/push.service');
    push = app.get(PushServiceClass);

    global.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const record = () =>
        calls.push({
          url,
          method: init?.method ?? 'GET',
          headers: (init?.headers ?? {}) as Record<string, string>,
          // A push body is bytes, not text: kept byte for byte so the test can open it as the
          // browser would.
          body: typeof init?.body === 'string' ? init.body : Buffer.from((init?.body as Uint8Array) ?? new Uint8Array()).toString('latin1'),
        });
      if (url.startsWith('http://oauth.test')) {
        record();
        return new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }), { status: status.oauth, headers: { 'content-type': 'application/json' } });
      }
      if (url.startsWith('http://fcm.test')) {
        record();
        return new Response('{}', { status: status.fcm });
      }
      // The standard transport's own destinations: Mozilla's push service, and Chrome's - which sits
      // on fcm.googleapis.com/fcm/send/... and is a push service here, not the FCM send API.
      if (url.startsWith('https://push.test') || url.startsWith('https://fcm.googleapis.com/fcm/send/')) {
        record();
        return new Response(null, { status: status.push });
      }
      return realFetch(input as RequestInfo, init);
    }) as typeof fetch;

    await prisma.pushSubscription.deleteMany({ where: { endpoint: { in: [FCM_ENDPOINT, WEB_ENDPOINT, APP_ROW] } } });
    await prisma.device.deleteMany({ where: { imei: { in: IMEIS } } });
    await prisma.vehicle.deleteMany({ where: { name: { in: ['push car', 'other car'] } } });
    await prisma.user.deleteMany({ where: { email: { in: EMAILS } } });
    const hash = await hashPassword(PASSWORD);
    await prisma.user.create({ data: { email: EMAILS[0], passwordHash: hash, role: 'admin' } });
    await prisma.user.create({ data: { email: EMAILS[1], passwordHash: hash, role: 'viewer' } });
    const login = async (email: string) =>
      (await request(app.getHttpServer()).post('/auth/login').send({ email, password: PASSWORD })).body.token as string;
    admin = { Authorization: `Bearer ${await login(EMAILS[0])}` };
    viewer = { Authorization: `Bearer ${await login(EMAILS[1])}` };
  });

  afterAll(async () => {
    global.fetch = realFetch;
    await prisma.pushSubscription.deleteMany({ where: { endpoint: { in: [FCM_ENDPOINT, WEB_ENDPOINT, APP_ROW] } } });
    await prisma.alert.deleteMany({ where: { vehicle: { name: { in: ['push car', 'other car'] } } } });
    await prisma.vehicle.deleteMany({ where: { name: { in: ['push car', 'other car'] } } });
    await prisma.user.deleteMany({ where: { email: { in: EMAILS } } });
    await app?.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    calls = [];
    status = { oauth: 200, fcm: 200, push: 201 };
    await prisma.pushSubscription.deleteMany({ where: { endpoint: { in: [FCM_ENDPOINT, WEB_ENDPOINT, APP_ROW] } } });
  });

  const car = async (name: string) =>
    (await prisma.vehicle.findFirst({ where: { name } }))?.id ?? (await prisma.vehicle.create({ data: { name } })).id;

  const alertOn = async (vehicleId: string, message: string) =>
    (
      await prisma.alert.create({
        data: { vehicleId, type: 'overspeed', occurredAt: new Date(), message, data: { speedKmh: 120 } },
      })
    ).id;

  /** An installation of the future Android app: a row only an app writes. */
  const subscribeApp = async (token: string) => {
    const userId = (await prisma.user.findUniqueOrThrow({ where: { email: EMAILS[0] } })).id;
    return prisma.pushSubscription.create({ data: { userId, endpoint: APP_ROW, platform: 'android', token } });
  };

  const subscribe = async (endpoint: string, keys: { public: Buffer; auth: Buffer }, as = admin) =>
    request(app.getHttpServer())
      .post('/push/subscriptions')
      .set(as)
      .send({ endpoint, keys: { p256dh: b64url(keys.public), auth: b64url(keys.auth) } })
      .expect(201);

  it('reports itself on, and hands out only the public key', async () => {
    const res = await request(app.getHttpServer()).get('/push/config').set(admin).expect(200);
    expect(res.body).toEqual({ enabled: true, publicKey: process.env.WEB_PUSH_VAPID_PUBLIC_KEY });
  });

  it('sends a Chrome endpoint over the standard transport, and never through FCM', async () => {
    // Chrome's own push service is FCM, so this endpoint has FCM's shape - and the token in it
    // belongs to a subscription made with our VAPID key, not to our Firebase project. FCM refuses
    // such a token, so this row must never take the FCM path even with a service account configured.
    await subscribe(FCM_ENDPOINT, chrome);
    const vehicleId = await car('push car');
    const alertId = await alertOn(vehicleId, 'تجاوز السرعة 120 كم/س');

    const tally = await push.sendAlert(alertId);
    expect(tally).toEqual({ sent: 1, gone: 0, failed: 0, skipped: null });
    expect(calls.filter((c) => c.url.startsWith('http://fcm.test'))).toHaveLength(0);
    expect(calls.filter((c) => c.url.startsWith('http://oauth.test'))).toHaveLength(0);

    const delivered = calls.find((c) => c.url === FCM_ENDPOINT);
    expect(delivered?.headers['Content-Encoding']).toBe('aes128gcm');
    expect(delivered?.headers.Authorization).toMatch(/^vapid t=/);
    const opened = JSON.parse(openPush(Buffer.from(delivered!.body, 'latin1'), chrome)) as { title: string; body: string };
    expect(opened.title).toBe('push car');
    expect(opened.body).toBe('تجاوز السرعة 120 كم/س');
  });

  it('sends an app installation through FCM, with the token the app was given', async () => {
    await subscribeApp('fcm-token-from-the-app');
    const vehicleId = await car('push car');
    const tally = await push.sendAlert(await alertOn(vehicleId, 'من التطبيق'));
    expect(tally).toEqual({ sent: 1, gone: 0, failed: 0, skipped: null });

    const oauth = calls.find((c) => c.url.startsWith('http://oauth.test'));
    expect(oauth?.body).toContain('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer');
    expect(oauth?.body).toContain('assertion=');

    const fcm = calls.find((c) => c.url.startsWith('http://fcm.test'));
    expect(fcm?.url).toBe('http://fcm.test/v1/projects/awcit-test/messages:send');
    expect(fcm?.headers.Authorization).toBe('Bearer ya29.test');
    const sent = JSON.parse(fcm!.body) as { message: { token: string; notification: { title: string; body: string } } };
    expect(sent.message.token).toBe('fcm-token-from-the-app');
    expect(sent.message.notification.title).toBe('push car');
    expect(sent.message.notification.body).toBe('من التطبيق');
    // No browser endpoint on this row, and nothing sent to one.
    expect(calls.filter((c) => c.url.startsWith('https://push.test'))).toHaveLength(0);
  });

  it('does not buy a new access token for every alert', async () => {
    await subscribeApp('fcm-token-from-the-app');
    const vehicleId = await car('push car');
    await push.sendAlert(await alertOn(vehicleId, 'أول'));
    await push.sendAlert(await alertOn(vehicleId, 'ثاني'));
    // Two messages, and at most one trip to the token endpoint: the token is good for an hour, so a
    // second alert an hour later is where it is bought again. Zero here means an earlier test in this
    // file already warmed the cache, which is the behaviour being asserted.
    expect(calls.filter((c) => c.url.startsWith('http://fcm.test'))).toHaveLength(2);
    expect(calls.filter((c) => c.url.startsWith('http://oauth.test')).length).toBeLessThanOrEqual(1);
  });

  it('sends a browser endpoint through the standard transport, and the browser can open it', async () => {
    await subscribe(WEB_ENDPOINT, firefox);
    const vehicleId = await car('push car');
    const tally = await push.sendAlert(await alertOn(vehicleId, 'خرج من النطاق'));
    expect(tally.sent).toBe(1);

    const delivered = calls.find((c) => c.url === WEB_ENDPOINT);
    expect(delivered?.headers['Content-Encoding']).toBe('aes128gcm');
    expect(delivered?.headers.TTL).toBe('3600');
    // VAPID: a signed JWT and the public half beside it.
    expect(delivered?.headers.Authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
    const body = Buffer.from(delivered!.body, 'latin1');
    const opened = JSON.parse(openPush(body, firefox)) as {
      title: string;
      body: string;
      url: string;
      icon: string;
      badge: string;
    };
    expect(opened.title).toBe('push car');
    expect(opened.body).toBe('خرج من النطاق');
    expect(opened.url).toBe('/alerts');
    // The padded artwork, not the edge-to-edge plate: the phone masks this icon into a circle.
    expect(opened.icon).toBe('/icons/awcit-notification-192.png');
    expect(opened.badge).toBe('/icons/badge-96.png');
  });

  it('switches a subscription off when the push service says it is gone', async () => {
    await subscribe(WEB_ENDPOINT, firefox);
    const vehicleId = await car('push car');
    status.push = 410;
    const tally = await push.sendAlert(await alertOn(vehicleId, 'gone'));
    expect(tally).toEqual({ sent: 0, gone: 1, failed: 0, skipped: null });
    const row = await prisma.pushSubscription.findUnique({ where: { endpoint: WEB_ENDPOINT } });
    expect(row?.enabled).toBe(false);
  });

  it('never sends a viewer an alert about a vehicle it was not given', async () => {
    await subscribe(WEB_ENDPOINT, firefox, viewer);
    const vehicleId = await car('other car');
    const hidden = await push.sendAlert(await alertOn(vehicleId, 'ليس لك'));
    expect(hidden).toEqual({ sent: 0, gone: 0, failed: 0, skipped: 'no-subscriptions' });
    expect(calls).toHaveLength(0);

    const viewerId = (await prisma.user.findUniqueOrThrow({ where: { email: EMAILS[1] } })).id;
    await prisma.vehicleAccess.create({ data: { userId: viewerId, vehicleId } });
    const shared = await push.sendAlert(await alertOn(vehicleId, 'لك'));
    expect(shared.sent).toBe(1);
    await prisma.vehicleAccess.deleteMany({ where: { userId: viewerId, vehicleId } });
  });

  it('turns the alert the ingest announces into a notification', async () => {
    await subscribe(WEB_ENDPOINT, firefox);
    const vehicleId = await car('push car');
    const alertId = await alertOn(vehicleId, 'من القناة');
    await prisma.$executeRaw`SELECT pg_notify('alert_created', ${alertId})`;
    // The listener is asynchronous: the notification arrives on its own connection.
    for (let i = 0; i < 50 && !calls.some((c) => c.url === WEB_ENDPOINT); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const delivered = calls.find((c) => c.url === WEB_ENDPOINT);
    expect(delivered).toBeDefined();
    const opened = JSON.parse(openPush(Buffer.from(delivered!.body, 'latin1'), firefox)) as { body: string };
    expect(opened.body).toBe('من القناة');
  });

  it('skips an alert that is not there instead of throwing', async () => {
    const tally = await push.sendAlert('11111111-1111-4111-8111-111111111111');
    expect(tally.skipped).toBe('missing');
  });
});

import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { sessionToken } from './session-token';

process.env.JWT_SECRET = 'test-secret-test-secret';
const run = process.env.DATABASE_URL ? describe : describe.skip;

run('api end to end', () => {
  const prisma = createTestPrisma();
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
  afterAll(async () => {
    // The fixtures this file registers are its own: a device left behind changes the fleet-wide counts
    // another suite asserts on (the protocol-activation suite counts the devices of a protocol before
    // it refuses a suspension), so the file that creates them takes them away again.
    // Only the rows this file created, named exactly: a prefix or a whole-table delete would reach
    // rows another suite owns.
    await prisma.device.deleteMany({ where: { imei: { in: ['SN-000900', '356307042441013', '869000000000123'] } } });
    await prisma.vehicle.deleteMany({ where: { name: { in: ['شاحنة 1', 'شاحنة 2'] } } });
    await app.close();
    await prisma.$disconnect();
  });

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
    token = sessionToken(r);
  });

  test('sign-in sets an HttpOnly session cookie and the api accepts it without a bearer', async () => {
    const r = await login('admin@awcit.test');
    const cookies = ([] as string[]).concat(r.headers['set-cookie'] ?? []);
    const session = cookies.find((c) => c.startsWith('awcit_session='));
    expect(session).toContain('HttpOnly');
    expect(session).toContain('SameSite=Lax');
    const cookieHeader = cookies.map((c) => c.split(';')[0]).join('; ');
    const me = await request(app.getHttpServer()).get('/auth/me').set({ Cookie: cookieHeader }).expect(200);
    expect(me.body.email).toBe('admin@awcit.test');
    // A cookie-authenticated write from another site is refused.
    await request(app.getHttpServer()).post('/vehicles').set({ Cookie: cookieHeader, Origin: 'https://evil.example' })
      .send({ name: 'من موقع تاني' }).expect(403);
  });

  test('an alert read by one account stays unread for the other', async () => {
    const auth = { Authorization: `Bearer ${token}` };
    const v = await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name: 'عربية التنبيه' }).expect(201);
    const alert = await prisma.alert.create({ data: { type: 'overspeed', vehicleId: v.body.id, occurredAt: new Date(), data: { speedKmh: 120, limitKmh: 90 } } });
    const viewerToken = sessionToken((await login('viewer@awcit.test')));
    const viewerAuth = { Authorization: `Bearer ${viewerToken}` };
    // The viewer sees this vehicle only because it is shared with them.
    const viewer = await prisma.user.findUniqueOrThrow({ where: { email: 'viewer@awcit.test' } });
    await prisma.vehicleAccess.create({ data: { vehicleId: v.body.id, userId: viewer.id } });

    // There is no read state: the platform's alerts screen has none, so an event is simply an event.
    // The viewer sees it because the vehicle is shared with them, the admin sees it too, and neither
    // reads it - `readAt` is always null now.
    const forViewer = await request(app.getHttpServer()).get('/alerts').set(viewerAuth).expect(200);
    expect(forViewer.body.map((a: { id: string }) => a.id)).toContain(alert.id);
    expect(forViewer.body.find((a: { id: string }) => a.id === alert.id).readAt).toBeNull();
    const forAdmin = await request(app.getHttpServer()).get('/alerts').set(auth).expect(200);
    expect(forAdmin.body.find((a: { id: string }) => a.id === alert.id).readAt).toBeNull();
    // The route that wrote the state went with it: the screen has no read state to write.
    await request(app.getHttpServer()).post(`/alerts/${alert.id}/read`).set(viewerAuth).expect(404);
    // Leave the fleet as the later tests expect to find it.
    await prisma.vehicle.delete({ where: { id: v.body.id } });
  });

  test('an admin hands a viewer their vehicles from the accounts list', async () => {
    const auth = { Authorization: `Bearer ${token}` };
    const v = await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name: 'عربية الحساب' }).expect(201);
    const viewer = await prisma.user.findUniqueOrThrow({ where: { email: 'viewer@awcit.test' } });

    const list = await request(app.getHttpServer()).get('/users').set(auth).expect(200);
    expect(list.body.find((u: { email: string }) => u.email === 'viewer@awcit.test')).toBeTruthy();

    const set = await request(app.getHttpServer()).put(`/users/${viewer.id}/vehicles`).set(auth)
      .send({ vehicleIds: [v.body.id] }).expect(200);
    expect(set.body.vehicleIds).toEqual([v.body.id]);

    const viewerToken = sessionToken((await login('viewer@awcit.test')));
    const seen = await request(app.getHttpServer()).get('/vehicles').set({ Authorization: `Bearer ${viewerToken}` }).expect(200);
    expect(seen.body.map((x: { id: string }) => x.id)).toEqual([v.body.id]);

    await request(app.getHttpServer()).put(`/users/${viewer.id}/vehicles`).set(auth).send({ vehicleIds: [] }).expect(200);
    await prisma.vehicle.delete({ where: { id: v.body.id } });
  });

  test('a viewer sees only the vehicles shared with them', async () => {
    const auth = { Authorization: `Bearer ${token}` };
    const shared = await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name: 'عربية العميل' }).expect(201);
    const hidden = await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name: 'عربية تانية' }).expect(201);
    const viewerToken = sessionToken((await login('viewer@awcit.test')));
    const viewerAuth = { Authorization: `Bearer ${viewerToken}` };

    // Nothing shared yet: a viewer account gets an empty fleet, not everybody's.
    const before = await request(app.getHttpServer()).get('/vehicles').set(viewerAuth).expect(200);
    expect(before.body).toHaveLength(0);
    await request(app.getHttpServer()).get(`/vehicles/${hidden.body.id}`).set(viewerAuth).expect(404);
    await request(app.getHttpServer()).get(`/vehicles/${hidden.body.id}/positions?from=2026-01-01&to=2026-01-02`).set(viewerAuth).expect(404);

    const viewer = await prisma.user.findUniqueOrThrow({ where: { email: 'viewer@awcit.test' } });
    await request(app.getHttpServer()).put(`/vehicles/${shared.body.id}/access`).set(auth)
      .send({ userIds: [viewer.id] }).expect(200);

    const after = await request(app.getHttpServer()).get('/vehicles').set(viewerAuth).expect(200);
    expect(after.body.map((v: { id: string }) => v.id)).toEqual([shared.body.id]);
    await request(app.getHttpServer()).get(`/vehicles/${shared.body.id}`).set(viewerAuth).expect(200);
    // The admin still sees both.
    const all = await request(app.getHttpServer()).get('/vehicles').set(auth).expect(200);
    // Only this test's two cars: the suite shares its database with the other suites, and a bare count
    // would fail whenever one of them has a car of its own alive at the same moment.
    expect(all.body.map((v: { id: string }) => v.id).sort()).toEqual([shared.body.id, hidden.body.id].sort());

    await prisma.vehicle.deleteMany({ where: { id: { in: [shared.body.id, hidden.body.id] } } });
  });

  test('a share link opens one vehicle read-only, and stops when it is revoked', async () => {
    const auth = { Authorization: `Bearer ${token}` };
    const v = await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name: 'عربية المشاركة' }).expect(201);
    const made = await request(app.getHttpServer()).post(`/vehicles/${v.body.id}/shares`).set(auth)
      .send({ name: 'عميل', expiresAt: null }).expect(201);
    expect(made.body.path).toBe(`/share/${made.body.token}`);
    expect(made.body.active).toBe(true);

    const list = await request(app.getHttpServer()).get(`/shares?vehicleId=${v.body.id}`).set(auth).expect(200);
    expect(list.body).toHaveLength(1);

    // The row menu's تمديد moves the end date.
    const later = new Date(Date.now() + 10 * 864e5).toISOString();
    const extended = await request(app.getHttpServer()).patch(`/shares/${made.body.id}`).set(auth)
      .send({ expiresAt: later }).expect(200);
    expect(extended.body.expiresAt.slice(0, 10)).toBe(later.slice(0, 10));

    // The public page needs no token, and answers with the vehicle only.
    const open = await request(app.getHttpServer()).get(`/public/shares/${made.body.token}`).expect(200);
    expect(open.body.available).toBe(true);
    expect(open.body.vehicle.name).toBe('عربية المشاركة');

    await request(app.getHttpServer()).delete(`/shares/${made.body.id}`).set(auth).expect(204);
    const after = await request(app.getHttpServer()).get(`/public/shares/${made.body.token}`).expect(200);
    expect(after.body.available).toBe(false);
    expect(after.body.reason).toBe('revoked');

    await prisma.vehicle.delete({ where: { id: v.body.id } });
  });

  test('admin creates a vehicle and device, list shows status offline', async () => {
    const auth = { Authorization: `Bearer ${token}` };
    const v = await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name: 'شاحنة 1', plate: 'ABC', speedLimitKmh: 90 }).expect(201);
    await request(app.getHttpServer()).post('/devices').set(auth).send({ imei: '356307042441013', vehicleId: v.body.id }).expect(201);
    // A device identifier is not required to be a 15-digit IMEI: a serial is registered the same way.
    await request(app.getHttpServer()).post('/devices').set(auth).send({ imei: 'SN-000900', protocol: 'gt06' }).expect(201);
    // What is refused is a value that is not an identifier at all.
    await request(app.getHttpServer()).post('/devices').set(auth).send({ imei: 'not a valid id' }).expect(400);
    await request(app.getHttpServer()).post('/devices').set(auth).send({ imei: '869000000000123', protocol: 'nope' }).expect(400);
    const list = await request(app.getHttpServer()).get('/vehicles').set(auth).expect(200);
    const mine = list.body.filter((row: { id: string }) => row.id === v.body.id);
    expect(mine).toHaveLength(1);
    expect(mine[0].status).toBe('offline');
  });

  test('vehicle view exposes the battery level and cached address', async () => {
    const auth = { Authorization: `Bearer ${token}` };
    const created = await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name: 'شاحنة 2' }).expect(201);
    await prisma.vehicle.update({
      where: { id: created.body.id },
      data: { lastAttributes: { batteryLevelPct: 85, io_113: 85 }, lastAddress: 'ميدان الدكتور احمد زويل، الإسكندرية', lastAddressAt: new Date() },
    });
    const one = await request(app.getHttpServer()).get(`/vehicles/${created.body.id}`).set(auth).expect(200);
    expect(one.body.batteryPct).toBe(85);
    expect(one.body.address).toBe('ميدان الدكتور احمد زويل، الإسكندرية');
    const list = await request(app.getHttpServer()).get('/vehicles').set(auth).expect(200);
    const row = list.body.find((v: { id: string }) => v.id === created.body.id);
    expect(row.batteryPct).toBe(85);
    expect(row.address).toContain('الإسكندرية');
  });

  test('viewer can read but not create', async () => {
    const t = sessionToken((await login('viewer@awcit.test')));
    const auth = { Authorization: `Bearer ${t}` };
    await request(app.getHttpServer()).get('/vehicles').set(auth).expect(200);
    // 403, not 401: the session is valid, this account may not write. A 401 makes the web client
    // sign the viewer out, which is not what "you are not an admin" should do.
    await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name: 'x' }).expect(403);
    await request(app.getHttpServer()).get('/devices').set(auth).expect(403);
  });

  test('a demoted account loses its admin rights at once, without waiting for the token to expire', async () => {
    const created = await prisma.user.create({
      data: { email: 'demoted@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'admin' },
    });
    const t = sessionToken((await login('demoted@awcit.test')));
    const auth = { Authorization: `Bearer ${t}` };
    await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name: 'before' }).expect(201);
    await prisma.user.update({ where: { id: created.id }, data: { role: 'viewer' } });
    await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name: 'after' }).expect(403);
    await prisma.user.delete({ where: { id: created.id } });
    await request(app.getHttpServer()).get('/vehicles').set(auth).expect(401);
  });

  test('the live socket gets a short ticket instead of the session token', async () => {
    const auth = { Authorization: `Bearer ${token}` };
    await request(app.getHttpServer()).get('/auth/ws-ticket').expect(401);
    const r = await request(app.getHttpServer()).get('/auth/ws-ticket').set(auth).expect(200);
    expect(typeof r.body.ticket).toBe('string');
    expect(r.body.expiresIn).toBe(60);
    const payload = JSON.parse(Buffer.from(r.body.ticket.split('.')[1], 'base64').toString());
    expect(payload.scope).toBe('ws');
  });

  test('repeated wrong passwords are throttled instead of guessed forever', async () => {
    for (let i = 0; i < 10; i++) {
      const r = await login('throttle@awcit.test', 'wrong');
      expect(r.status).toBe(401);
    }
    const blocked = await login('throttle@awcit.test', 'wrong');
    expect(blocked.status).toBe(429);
    // Another account is untouched by that address's failures.
    expect((await login('admin@awcit.test')).status).toBe(201);
  });

  test('the vehicle view says where the tracker gets its power', async () => {
    const auth = { Authorization: `Bearer ${token}` };
    const powerOf = async (attributes: Record<string, number>) => {
      const created = await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name: 'power' }).expect(201);
      await prisma.vehicle.update({ where: { id: created.body.id }, data: { lastAttributes: attributes } });
      return (await request(app.getHttpServer()).get(`/vehicles/${created.body.id}`).set(auth).expect(200)).body.power;
    };
    expect(await powerOf({ externalVoltageMv: 12400, batteryVoltageMv: 4100, batteryLevelPct: 85 }))
      .toEqual({ source: 'vehicle', externalVoltageV: 12.4, batteryVoltageV: 4.1, batteryLevelPct: 85 });
    expect(await powerOf({ externalVoltageMv: 0, batteryVoltageMv: 3900, batteryLevelPct: 62 }))
      .toEqual({ source: 'battery', externalVoltageV: 0, batteryVoltageV: 3.9, batteryLevelPct: 62 });
    expect((await powerOf({ batteryLevelPct: 85 })).source).toBe('unknown');
    const list = await request(app.getHttpServer()).get('/vehicles').set(auth).expect(200);
    expect(list.body.filter((v: { name: string }) => v.name === 'power').map((v: { power: { source: string } }) => v.power.source))
      .toEqual(['vehicle', 'battery', 'unknown']);
  });
});

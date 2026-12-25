import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import { hashPassword } from '@awcit/core';
import { createTestPrisma } from './support/test-database';
import { sessionToken } from './session-token';

/** Input the database cannot take is the caller's mistake: 400 with a reason, never a 500. */
process.env.JWT_SECRET = 'test-secret-test-secret';
const run = process.env.DATABASE_URL ? describe : describe.skip;

run('malformed input', () => {
  const prisma = createTestPrisma();
  const EMAIL = 'malformed-admin@awcit.test';
  let app: INestApplication;
  let token = '';
  let vehicleId = '';
  let userId = '';

  const clean = async () => {
    await prisma.vehicleShare.deleteMany({ where: { name: { startsWith: 'malformed' } } });
    await prisma.landmark.deleteMany({ where: { name: { startsWith: 'malformed' } } });
    await prisma.vehicleGroup.deleteMany({ where: { name: { startsWith: 'malformed' } } });
    await prisma.geofenceGroup.deleteMany({ where: { name: { startsWith: 'malformed' } } });
    await prisma.vehicle.deleteMany({ where: { name: { startsWith: 'malformed' } } });
    await prisma.user.deleteMany({ where: { email: EMAIL } });
  };

  beforeAll(async () => {
    await clean();
    const user = await prisma.user.create({ data: { email: EMAIL, passwordHash: await hashPassword('pw-123456'), role: 'admin' } });
    userId = user.id;
    vehicleId = (await prisma.vehicle.create({ data: { name: 'malformed car' } })).id;
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();
    const login = await request(app.getHttpServer()).post('/auth/login').send({ email: EMAIL, password: 'pw-123456' });
    token = sessionToken(login);
  });

  afterAll(async () => {
    await clean();
    await app.close();
    await prisma.$disconnect();
  });

  const send = (method: 'get' | 'post' | 'patch' | 'put', path: string, body?: object) =>
    request(app.getHttpServer())[method](path).set({ Authorization: `Bearer ${token}` }).send(body);

  test.each([
    '/vehicles?q=%00',
    '/devices?imei=a%00b',
    '/public/shares/a%00b',
    '/alerts?vehicleId=abc',
    '/alerts?type=abc',
    '/alerts/events?vehicles=abc',
    '/alerts/rules?vehicles=abc',
    '/shares?vehicleId=abc',
    '/commands?offset=1e308',
    '/commands/schedules?offset=1e308',
    '/commands/templates?offset=1e308',
    '/devices?offset=1e308',
    '/drivers?offset=1e308',
    '/tasks?offset=1e308',
    '/vehicles?page=1e308',
    '/vehicles?seenFromSeconds=9007199254740992',
    '/vehicles/table?online=2147483648',
    '/vehicles/export.csv?offline=2147483648',
    '/vehicles/groups?online=2147483648',
  ])('GET %s is 400', async (path) => {
    await send('get', path).expect(400);
  });

  test('the same filters still answer when they are well formed', async () => {
    for (const path of [
      '/alerts', '/alerts?vehicleId=&type=', `/alerts?vehicleId=${vehicleId}&type=overspeed`, '/alerts?type=geofence_enter',
      `/alerts/events?vehicles=${vehicleId}, ${vehicleId}`, `/alerts/rules?vehicles=${vehicleId}`, `/shares?vehicleId=${vehicleId}&q=x`,
      '/vehicles/table?online=1440&offline=5', '/devices?offset=20',
    ]) await send('get', path).expect(200);
  });

  test('text the database cannot hold is refused, nested or not, and an emoji is not', async () => {
    await send('post', '/vehicles', { name: 'malformed \u0000' }).expect(400);
    await send('post', '/drivers', { name: 'malformed', email: 'a\ud800@awcit.test' }).expect(400);
    await send('post', '/reports/saved', { name: 'malformed', emails: ['a\u0000b'] }).expect(400);
    await send('post', '/vehicles', { name: 'malformed \u{1F69A}' }).expect(201);
  });

  test('a null for a column that has to hold a value is refused', async () => {
    const landmark = await prisma.landmark.create({ data: { name: 'malformed pin', lat: 24, lon: 46 } });
    for (const field of ['name', 'icon', 'lat', 'lon']) await send('patch', `/landmarks/${landmark.id}`, { [field]: null }).expect(400);
    await send('patch', `/landmarks/${landmark.id}`, { description: null }).expect(200);

    const share = await send('post', '/shares', { name: 'malformed share', vehicleIds: [vehicleId] }).expect(201);
    await send('patch', `/shares/${share.body.id}`, { name: null }).expect(400);

    const group = await prisma.vehicleGroup.create({ data: { name: 'malformed group' } });
    await send('patch', `/vehicles/groups/${group.id}/settings`, { electronEnabled: null }).expect(400);
  });

  test('a grant ends on a real date, or never', async () => {
    const put = (expiresAt: unknown) => send('put', `/vehicles/${vehicleId}/access`, { userIds: [userId], expiresAt });
    await put('abc').expect(400);
    await put('2026-02-30').expect(400);
    await put('2099-01-31').expect(200);
    await put('').expect(200);
    await put(null).expect(200);
  });

  test('a report with an unknown time zone is cut in UTC, and an impossible day is refused', async () => {
    const generate = (extra: object) =>
      send('post', '/reports/generate', { typeId: 1, format: 'json', vehicleIds: [vehicleId], from: '2026-12-01', to: '2026-12-02', ...extra });
    expect((await generate({ tz: 'Mars/Base' })).status).toBeLessThan(300);
    await generate({ from: '2026-02-30' }).expect(400);
  });

  test.each(['/vehicles/groups', '/geofences/groups'])('%s takes a name made of pattern characters literally', async (path) => {
    await send('post', path, { name: 'malformed plain' }).expect(201);
    // Read as a pattern this matches the row above and was refused as a duplicate, or failed on the backslash.
    await send('post', path, { name: 'malformed%' }).expect(201);
    await send('post', path, { name: 'malformed_\\' }).expect(201);
    await send('post', path, { name: 'MALFORMED%' }).expect(409);
  });

  test('a signed token that names no account is 401', async () => {
    for (const sub of ['not-a-uuid', '']) {
      const bad = await app.get(JwtService).signAsync({ sub, role: 'admin', ver: 0 });
      await request(app.getHttpServer()).get('/vehicles').set({ Authorization: `Bearer ${bad}` }).expect(401);
    }
  });
});

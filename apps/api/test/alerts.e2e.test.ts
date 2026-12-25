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
 * /alerts/rules and /alerts/events: the screens behind «التنبيهات».
 *
 * What this holds: a rule is saved with its type's own parameters and nothing else, a parameter set
 * that does not fit its type is refused naming the field, a type whose list is still empty is refused
 * naming the list, the green switch turns a rule off without rewriting it, an unknown type is refused,
 * a viewer may read the screen but may not change it, and the events table's filters, sorting and
 * selection delete do what the columns promise.
 *
 * The events are written straight into the table here: producing one from a rule is the ingest's job
 * (phase 2), and this suite is about the screens and their contract, not the engine.
 */
run('alerts', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let admin: { Authorization: string };
  let viewer: { Authorization: string };
  let carA = '';
  let carB = '';
  let zone = '';
  const RULE = 'قاعدة اختبار التنبيهات';
  const ADMIN = 'alerts-admin@awcit.test';
  const VIEWER = 'alerts-viewer@awcit.test';

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const login = async (email: string) =>
    request(app.getHttpServer()).post('/auth/login').send({ email, password: 'pw-123456' });
  const post = (path: string, body: Record<string, unknown>, headers = admin) =>
    request(app.getHttpServer()).post(path).set(headers).send(body);

  beforeAll(async () => {
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();

    await prisma.alertRule.deleteMany({ where: { name: { startsWith: RULE } } });
    await prisma.alert.deleteMany({ where: { vehicle: { name: { in: ['alerts car A', 'alerts car B'] } } } });
    await prisma.vehicle.deleteMany({ where: { name: { in: ['alerts car A', 'alerts car B'] } } });
    await prisma.geofence.deleteMany({ where: { name: 'alerts zone' } });
    await prisma.user.deleteMany({ where: { email: { in: [ADMIN, VIEWER] } } });

    await prisma.user.create({ data: { email: ADMIN, passwordHash: await hashPassword('pw-123456'), role: 'admin' } });
    await prisma.user.create({ data: { email: VIEWER, passwordHash: await hashPassword('pw-123456'), role: 'viewer' } });
    const [a, b] = await Promise.all([
      prisma.vehicle.create({ data: { name: 'alerts car A' } }),
      prisma.vehicle.create({ data: { name: 'alerts car B' } }),
    ]);
    carA = a.id; carB = b.id;
    zone = (await prisma.geofence.create({ data: { name: 'alerts zone', shape: 'circle', centerLat: 24.7, centerLon: 46.6, radiusM: 500 } })).id;

    admin = auth(sessionToken((await login(ADMIN))));
    viewer = auth(sessionToken((await login(VIEWER))));
  });

  afterAll(async () => {
    await prisma.alertRule.deleteMany({ where: { name: { startsWith: RULE } } });
    await prisma.alert.deleteMany({ where: { vehicle: { name: { in: ['alerts car A', 'alerts car B'] } } } });
    await prisma.vehicle.deleteMany({ where: { id: { in: [carA, carB] } } });
    await prisma.geofence.deleteMany({ where: { name: 'alerts zone' } });
    await prisma.user.deleteMany({ where: { email: { in: [ADMIN, VIEWER] } } });
    await app.close();
  });

  it('saves an overspeed rule with its own parameters and the vehicles it watches', async () => {
    const res = await post('/alerts/rules', {
      name: `${RULE} سرعة`, type: 'overspeed', enabled: true,
      params: { speedLimitKmh: 90, durationSeconds: 60, zoneIds: ['ignored'] },
      deviceIds: [carA, carB], zoneIds: [],
      color: '#ff0000', sound: 'beepbeep', popupSeconds: 15,
    });
    expect(res.status).toBe(201);
    expect(res.body.params).toEqual({ speedLimitKmh: 90, durationSeconds: 60 });
    expect(res.body.deviceIds.sort()).toEqual([carA, carB].sort());
    expect(res.body.color).toBe('#ff0000');
    expect(res.body.sound).toBe('beepbeep');
    // The platform's defaults for the switches the form did not send.
    expect(res.body.pushEnabled).toBe(true);
    expect(res.body.emailEnabled).toBe(false);
  });

  it('refuses a parameter set that does not fit its type, naming the field', async () => {
    const res = await post('/alerts/rules', { name: `${RULE} ناقص`, type: 'overspeed', params: { speedLimitKmh: 90 } });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('durationSeconds');
  });

  it('refuses an out-of-range value and an unknown select code', async () => {
    const fast = await post('/alerts/rules', { name: `${RULE} سريع`, type: 'overspeed', params: { speedLimitKmh: 400, durationSeconds: 60 } });
    expect(fast.status).toBe(400);
    expect(fast.body.message).toContain('speedLimitKmh');

    const state = await post('/alerts/rules', { name: `${RULE} حالة`, type: 'ignition_change', params: { state: 'maybe' } });
    expect(state.status).toBe(400);
    expect(state.body.message).toContain('state');
  });

  it('refuses a type whose list is empty, naming the list', async () => {
    const res = await post('/alerts/rules', { name: `${RULE} حدود`, type: 'geofence_enter', params: { zoneIds: [] } });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('حدود جغرافية');
  });

  it('saves a geofence rule with its zones, and keeps them apart from the vehicle list', async () => {
    const res = await post('/alerts/rules', {
      name: `${RULE} حدود`, type: 'geofence_both', params: { zoneIds: [zone] }, zoneIds: [zone], deviceIds: [carA],
    });
    expect(res.status).toBe(201);
    expect(res.body.zoneIds).toEqual([zone]);
    expect(res.body.params.zoneIds).toEqual([zone]);
  });

  it('turns a rule off without rewriting it, and lists it by type and by vehicle', async () => {
    const created = await post('/alerts/rules', { name: `${RULE} مفتاح`, type: 'sos', params: {}, deviceIds: [carB] });
    const id = created.body.id;
    const off = await request(app.getHttpServer()).patch(`/alerts/rules/${id}/enabled`).set(admin).send({ enabled: false });
    expect(off.status).toBe(200);
    expect(off.body.enabled).toBe(false);

    const byType = await request(app.getHttpServer()).get('/alerts/rules?type=sos').set(admin);
    expect(byType.body.some((rule: { id: string }) => rule.id === id)).toBe(true);
    const byVehicle = await request(app.getHttpServer()).get(`/alerts/rules?vehicles=${carB}`).set(admin);
    expect(byVehicle.body.some((rule: { id: string }) => rule.id === id)).toBe(true);
    const otherVehicle = await request(app.getHttpServer()).get(`/alerts/rules?vehicles=${carA}`).set(admin);
    expect(otherVehicle.body.some((rule: { id: string }) => rule.id === id)).toBe(false);
  });

  it('refuses an unknown type, and a write from a viewer', async () => {
    const unknown = await post('/alerts/rules', { name: `${RULE} مجهول`, type: 'teleport', params: {} });
    expect(unknown.status).toBe(400);

    const asViewer = await post('/alerts/rules', { name: `${RULE} عارض`, type: 'sos', params: {} }, viewer);
    expect(asViewer.status).toBe(403);

    // Reading is allowed for a viewer: the screen is theirs to watch.
    const read = await request(app.getHttpServer()).get('/alerts/rules').set(viewer);
    expect(read.status).toBe(200);
  });

  it('deletes a rule and keeps the events it produced', async () => {
    const created = await post('/alerts/rules', { name: `${RULE} حذف`, type: 'sos', params: {}, deviceIds: [carA] });
    const ruleId = created.body.id;
    await prisma.alert.create({
      data: { type: 'sos', vehicleId: carA, occurredAt: new Date(), ruleId, message: 'اختبار' },
    });

    const gone = await request(app.getHttpServer()).delete(`/alerts/rules/${ruleId}`).set(admin);
    expect(gone.status).toBe(204);

    const kept = await prisma.alert.findMany({ where: { vehicleId: carA, type: 'sos' }, select: { ruleId: true, message: true } });
    expect(kept).toHaveLength(1);
    // The rule is gone, the event is not: rule_id is nulled, the message it wrote stays.
    expect(kept[0].ruleId).toBeNull();
    expect(kept[0].message).toBe('اختبار');
  });

  it('filters, sorts and pages the events table', async () => {
    const base = Date.UTC(2026, 11, 20, 8, 0, 0);
    await prisma.alert.deleteMany({ where: { vehicleId: { in: [carA, carB] } } });
    await prisma.alert.createMany({
      data: [
        { type: 'overspeed', vehicleId: carA, occurredAt: new Date(base), speedKmh: 120, message: 'سرعة عالية' },
        { type: 'overspeed', vehicleId: carB, occurredAt: new Date(base + 3_600_000), speedKmh: 95, message: 'سرعة' },
        { type: 'sos', vehicleId: carA, occurredAt: new Date(base + 7_200_000), speedKmh: 0, message: 'استغاثة' },
      ],
    });

    const all = await request(app.getHttpServer()).get('/alerts/events?pageSize=20').set(admin);
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(3);
    // Newest first by default.
    expect(all.body.rows[0].message).toBe('استغاثة');

    const bySpeed = await request(app.getHttpServer()).get('/alerts/events?sort=speed&dir=desc').set(admin);
    expect(bySpeed.body.rows.map((r: { speedKmh: number }) => r.speedKmh)).toEqual([120, 95, 0]);

    const byVehicle = await request(app.getHttpServer()).get(`/alerts/events?vehicles=${carB}`).set(admin);
    expect(byVehicle.body.total).toBe(1);

    const searched = await request(app.getHttpServer()).get(`/alerts/events?q=${encodeURIComponent('استغاثة')}`).set(admin);
    expect(searched.body.total).toBe(1);

    const window = await request(app.getHttpServer())
      .get(`/alerts/events?from=${new Date(base).toISOString()}&to=${new Date(base + 3_600_000).toISOString()}`)
      .set(admin);
    expect(window.body.total).toBe(2);

    const firstPage = await request(app.getHttpServer()).get('/alerts/events?pageSize=2&page=1').set(admin);
    expect(firstPage.body.rows).toHaveLength(2);
    expect(firstPage.body.total).toBe(3);
  });

  it('deletes the selected events, and only an admin may', async () => {
    const rows = await prisma.alert.findMany({ where: { vehicleId: carB }, select: { id: true } });
    const ids = rows.map((r) => r.id);
    expect(ids.length).toBeGreaterThan(0);

    const asViewer = await request(app.getHttpServer()).delete('/alerts/events').set(viewer).send({ ids });
    expect(asViewer.status).toBe(403);

    const gone = await request(app.getHttpServer()).delete('/alerts/events').set(admin).send({ ids });
    expect(gone.status).toBe(200);
    expect(gone.body.deleted).toBe(ids.length);
    expect(await prisma.alert.count({ where: { vehicleId: carB } })).toBe(0);
  });
});

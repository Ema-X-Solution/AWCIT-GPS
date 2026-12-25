import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { WsAdapter } from '@nestjs/platform-ws';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { WebSocket } from 'ws';
import { hashPassword } from '@awcit/core';
import { createTestPrisma } from './support/test-database';
import { sessionToken } from './session-token';

process.env.JWT_SECRET = 'test-secret-test-secret';

const run = process.env.DATABASE_URL ? describe : describe.skip;

/**
 * Two customers on one deployment. Every list is asked for as each of them, and an answer that
 * carries the other one's marker anywhere is a failure, whatever field it sits in.
 */
run('one customer never reads another', () => {
  const prisma = createTestPrisma();
  const tag = randomUUID().slice(0, 8);
  const A = `mine-${tag}`;
  const B = `other-${tag}`;
  const NOTICE = `ops-${tag}@awcit.test`;
  const vehicle = { a: randomUUID(), b: randomUUID() };
  const ids = { taskB: '', driverB: '', schedule: '' };
  let app: INestApplication;
  let admin = '';
  let viewer = '';

  const get = (path: string, token = viewer) =>
    request(app.getHttpServer()).get(path).set({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.listen(0, '127.0.0.1');

    const passwordHash = await hashPassword('pw-123456');
    const adminRow = await prisma.user.create({ data: { email: `scope-admin-${tag}@awcit.test`, passwordHash, role: 'admin' } });
    const viewerRow = await prisma.user.create({ data: { email: `scope-viewer-${tag}@awcit.test`, passwordHash, role: 'viewer' } });
    const login = async (email: string) =>
      sessionToken((await request(app.getHttpServer()).post('/auth/login').send({ email, password: 'pw-123456' })));
    admin = await login(adminRow.email);
    viewer = await login(viewerRow.email);

    for (const [key, name] of [['a', A], ['b', B]] as const) {
      const vehicleId = vehicle[key];
      await prisma.vehicle.create({ data: { id: vehicleId, name, plate: name } });
      const device = await prisma.device.create({
        data: { imei: `35${key === 'a' ? 1 : 2}${String(Date.now()).slice(-12)}`, vehicleId },
      });
      const rule = await prisma.alertRule.create({
        data: { name, type: 'overspeed', emails: NOTICE, webhookUrl: `https://${NOTICE}`, devices: { create: { vehicleId } } },
      });
      await prisma.alert.create({ data: { vehicleId, type: 'overspeed', occurredAt: new Date(), ruleId: rule.id, message: name } });
      await prisma.deviceCommand.create({ data: { deviceId: device.id, kind: 'custom', payload: name, status: 'sent', createdByEmail: NOTICE } });
      const schedule = await prisma.scheduledCommand.create({
        data: {
          kind: 'custom', text: name, runAt: new Date(Date.now() + 86_400_000), createdByEmail: NOTICE,
          devices: { create: { deviceId: device.id } },
        },
      });
      await prisma.gprsTemplate.create({
        data: { title: name, scope: 'devices', message: name, createdByEmail: NOTICE, devices: { create: { deviceId: device.id } } },
      });
      const driver = await prisma.driver.create({ data: { name, phone: name, vehicles: { create: { vehicleId } } } });
      const group = await prisma.taskGroup.create({ data: { name } });
      const task = await prisma.task.create({ data: { title: name, pickupAddress: name, vehicleId, groupId: group.id } });
      const zones = await prisma.geofenceGroup.create({ data: { name } });
      await prisma.geofence.create({ data: { name, groupId: zones.id, vehicles: { create: { vehicleId } } } });
      if (key === 'a') ids.schedule = schedule.id;
      else { ids.taskB = task.id; ids.driverB = driver.id; }
    }
    // Tied to no vehicle at all: nothing says whose site it is.
    await prisma.geofence.create({ data: { name: `${B}-loose` } });
    await prisma.vehicleAccess.create({ data: { vehicleId: vehicle.a, userId: viewerRow.id } });
  }, 60_000);

  afterAll(async () => {
    const mine = { contains: tag };
    await prisma.alertRule.deleteMany({ where: { name: mine } });
    await prisma.scheduledCommand.deleteMany({ where: { text: mine } });
    await prisma.gprsTemplate.deleteMany({ where: { title: mine } });
    await prisma.driver.deleteMany({ where: { name: mine } });
    await prisma.task.deleteMany({ where: { title: mine } });
    await prisma.taskGroup.deleteMany({ where: { name: mine } });
    await prisma.geofence.deleteMany({ where: { name: mine } });
    await prisma.geofenceGroup.deleteMany({ where: { name: mine } });
    await prisma.savedReport.deleteMany({ where: { name: mine } });
    await prisma.device.deleteMany({ where: { vehicleId: { in: [vehicle.a, vehicle.b] } } });
    await prisma.vehicle.deleteMany({ where: { id: { in: [vehicle.a, vehicle.b] } } });
    await prisma.user.deleteMany({ where: { email: mine } });
    await app?.close();
    await prisma.$disconnect();
  });

  it.each([
    '/alerts', '/alerts/events?pageSize=100', '/alerts/rules', '/commands?limit=200', '/commands/schedules?limit=200',
    '/commands/templates?limit=100', '/drivers?limit=100', '/tasks?limit=100', '/tasks/groups', '/geofences', '/geofences/groups',
  ])('GET %s answers with the account\'s own rows only', async (path) => {
    const text = JSON.stringify((await get(path).expect(200)).body);
    expect(text).toContain(A);
    expect(text).not.toContain(B);
    expect(text).not.toContain(vehicle.b);
    expect(text).not.toContain(NOTICE);
    // The same question from an admin still covers both, so the filter is the account's and not a gap.
    const all = JSON.stringify((await get(path, admin).expect(200)).body);
    expect(all).toContain(A);
    expect(all).toContain(B);
  });

  it('a requested vehicle narrows the scope and never replaces it', async () => {
    expect((await get(`/alerts?vehicleId=${vehicle.b}`).expect(200)).body).toEqual([]);
    expect((await get(`/alerts?vehicleId=${vehicle.a}`).expect(200)).body).toHaveLength(1);
    expect((await get(`/alerts/events?vehicles=${vehicle.b}`).expect(200)).body.total).toBe(0);
    expect((await get(`/alerts/events?vehicles=${vehicle.a},${vehicle.b}`).expect(200)).body.total).toBe(1);
  });

  it('answers another customer\'s task and driver as missing', async () => {
    await get(`/tasks/${ids.taskB}`).expect(404);
    await get(`/drivers/${ids.driverB}`).expect(404);
    await get(`/tasks/${ids.taskB}`, admin).expect(200);
  });

  it('counts only the account\'s own tasks on the summary', async () => {
    const { tasks } = (await get('/overview?card=latest_tasks').expect(200)).body.data;
    expect(tasks.reduce((sum: number, row: { count: number }) => sum + row.count, 0)).toBe(1);
  });

  it('keeps a saved report with the account that saved it', async () => {
    const body = { name: `saved ${tag}`, typeId: 1, format: 'pdf', vehicleIds: [vehicle.a] };
    const server = app.getHttpServer();
    const theirs = (await request(server).post('/reports/saved').set({ Authorization: `Bearer ${admin}` }).send(body).expect(201)).body.id;
    const own = (await request(server).post('/reports/saved').set({ Authorization: `Bearer ${viewer}` }).send(body).expect(201)).body.id;

    expect((await get('/reports/saved').expect(200)).body.map((row: { id: string }) => row.id)).toEqual([own]);
    await request(server).patch(`/reports/saved/${theirs}`).set({ Authorization: `Bearer ${viewer}` }).send(body).expect(404);
    await request(server).delete(`/reports/saved/${theirs}`).set({ Authorization: `Bearer ${viewer}` }).expect(404);
    expect(await prisma.savedReport.count({ where: { id: theirs } })).toBe(1);
    await request(server).delete(`/reports/saved/${own}`).set({ Authorization: `Bearer ${viewer}` }).expect(204);
    await request(server).delete(`/reports/saved/${theirs}`).set({ Authorization: `Bearer ${admin}` }).expect(204);
  });

  it('refuses a report period longer than the limit', async () => {
    await get('/reports/summary?from=2024-01-01T00:00:00Z&to=2026-01-01T00:00:00Z').expect(400);
  });

  it('a socket ticket is not a session, and opens one socket', async () => {
    const { ticket } = (await get('/auth/ws-ticket').expect(200)).body;
    await get('/vehicles', ticket).expect(401);
    await get('/auth/ws-ticket', ticket).expect(401);

    const url = `${(await app.getUrl()).replace('http:', 'ws:')}/ws?token=${ticket}`;
    /** The close code when the server hangs up, or null when it leaves the socket open. */
    const closed = (ws: WebSocket) => new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 500);
      ws.once('close', (code) => { clearTimeout(timer); resolve(code); });
    });
    const first = new WebSocket(url);
    expect(await closed(first)).toBeNull();
    expect(await closed(new WebSocket(url))).toBe(4401);
    first.terminate();
  });

  it('answers a broken cookie and a malformed id as the caller\'s mistake', async () => {
    await request(app.getHttpServer()).get('/auth/me').set('Cookie', 'awcit_session=%E0%A4%A').expect(401);
    await request(app.getHttpServer()).delete('/commands/schedules/abc').set({ Authorization: `Bearer ${admin}` }).expect(400);
  });

  it('attempts sent together cannot pass the login limit', async () => {
    const email = `scope-guess-${tag}@awcit.test`;
    const answers = await Promise.all(Array.from({ length: 25 }, () =>
      request(app.getHttpServer()).post('/auth/login').send({ email, password: 'wrong' })));
    expect(answers.filter((r) => r.status === 401)).toHaveLength(10);
    expect(answers.filter((r) => r.status === 429)).toHaveLength(15);
  });

  it('closes a schedule a stopped process left running, without sending it again', async () => {
    const { SchedulesService } = await import('../src/commands/schedules.service');
    const old = new Date(Date.now() - 60 * 60_000);
    await prisma.$executeRaw`UPDATE scheduled_commands SET status = 'running', recurrence = 'exact', updated_at = ${old} WHERE id = ${ids.schedule}::uuid`;
    const before = await prisma.deviceCommand.count();
    await app.get(SchedulesService).tick();
    const row = await prisma.scheduledCommand.findUniqueOrThrow({ where: { id: ids.schedule } });
    expect(row.status).toBe('failed');
    expect(row.lastError).toBeTruthy();
    expect(await prisma.deviceCommand.count()).toBe(before);
  });
});

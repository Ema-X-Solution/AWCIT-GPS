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

/** The vehicles screen end to end: the ten filter conditions, the badge, the table, the export, groups and preferences. */
run('vehicles screen', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let auth: { Authorization: string };
  let viewer: { Authorization: string };
  const id: Record<string, string> = {};
  const deviceId: Record<string, string> = {};

  const post = (path: string, body: object, as = auth) => request(app.getHttpServer()).post(path).set(as).send(body);
  const get = (path: string, as = auth) => request(app.getHttpServer()).get(path).set(as);
  const list = async (query = '') => (await get(`/vehicles${query}`).expect(200)).body;
  const keys = (rows: { id: string }[]) => {
    const byId = Object.fromEntries(Object.entries(id).map(([k, v]) => [v, k]));
    return rows.map((r) => byId[r.id]).sort();
  };

  beforeAll(async () => {
    await prisma.userPreference.deleteMany();
    await prisma.vehicleGroup.deleteMany();
    await prisma.alert.deleteMany();
    await prisma.device.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.user.deleteMany();
    await prisma.user.create({ data: { email: 'admin@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'admin' } });
    await prisma.user.create({ data: { email: 'viewer@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'viewer' } });

    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();

    const login = async (email: string) =>
      sessionToken((await request(app.getHttpServer()).post('/auth/login').send({ email, password: 'pw-123456' }))) as string;
    auth = { Authorization: `Bearer ${await login('admin@awcit.test')}` };
    viewer = { Authorization: `Bearer ${await login('viewer@awcit.test')}` };

    const now = Date.now();
    const fresh = new Date(now - 30_000);
    const stale = new Date(now - 3_600_000);
    const make = async (
      key: string,
      opts: { name: string; plate: string; imei?: string; deviceEnabled?: boolean; state: object },
    ) => {
      const created = await post('/vehicles', { name: opts.name, plate: opts.plate }).expect(201);
      id[key] = created.body.id;
      if (opts.imei) {
        const device = await post('/devices', { imei: opts.imei, vehicleId: created.body.id }).expect(201);
        deviceId[key] = device.body.id;
        if (opts.deviceEnabled === false) {
          await prisma.device.update({ where: { id: device.body.id }, data: { enabled: false } });
        }
      }
      await prisma.vehicle.update({ where: { id: created.body.id }, data: opts.state as never });
    };

    await make('moving', {
      name: 'شاحنة متحركة', plate: 'PLT-1', imei: '356307042441001',
      state: { lastPositionAt: fresh, lastSpeedKmh: 50, ignition: true, lastAttributes: { movement: true } },
    });
    await make('stopped', {
      name: 'شاحنة واقفة', plate: 'PLT-2', imei: '356307042441002',
      state: { lastPositionAt: fresh, lastSpeedKmh: 0, ignition: false, lastAttributes: { movement: false } },
    });
    await make('idle', {
      name: 'شاحنة خاملة', plate: 'PLT-3', imei: '356307042441003',
      state: { lastPositionAt: fresh, lastSpeedKmh: 0, ignition: true },
    });
    await make('offline', {
      name: 'شاحنة بعيدة', plate: 'PLT-4', imei: '356307042441004',
      state: { lastPositionAt: stale, lastSpeedKmh: 0, ignition: false },
    });
    await make('expired', {
      name: 'شاحنة منتهية', plate: 'PLT-5', imei: '356307042441005',
      state: { lastPositionAt: fresh, lastSpeedKmh: 0, ignition: false, simExpiresAt: new Date(now - 5 * 86_400_000) },
    });
    await make('disabled', {
      name: 'شاحنة موقوفة', plate: 'PLT-6', imei: '356307042441006', deviceEnabled: false,
      state: { lastPositionAt: fresh, lastSpeedKmh: 50, ignition: true },
    });
    await make('nodevice', { name: 'شاحنة بلا جهاز', plate: 'PLT-7', state: { lastPositionAt: null } });
    await make('motion', {
      name: 'شاحنة حركة', plate: 'PLT-8', imei: '356307042441008',
      state: { lastPositionAt: fresh, lastSpeedKmh: 0, ignition: false, lastAttributes: { movement: true } },
    });
  });

  afterAll(async () => { await app.close(); await prisma.$disconnect(); });

  test('the live list keeps its array shape and adds the new fields', async () => {
    const rows = await list();
    expect(Array.isArray(rows)).toBe(true);
    expect(rows).toHaveLength(8);
    const moving = rows.find((v: { id: string }) => v.id === id.moving);
    expect(moving).toMatchObject({
      status: 'moving', groupId: null, groupName: null, imei: '356307042441001',
      deviceEnabled: true, simExpiresAt: null,
    });
    expect(moving.lastSeenAt).toBeNull();
    expect(rows.find((v: { id: string }) => v.id === id.nodevice).deviceEnabled).toBeNull();
  });

  test('the badge is one of six values, in the agreed precedence', async () => {
    const rows = await list();
    const byKey = Object.fromEntries(keys(rows).map((key, i) => [key, rows.find((v: { id: string }) => v.id === id[key]).status]));
    expect(byKey).toEqual({
      moving: 'moving', stopped: 'stopped', idle: 'idle', offline: 'offline',
      expired: 'expired', disabled: 'disabled', nodevice: 'offline', motion: 'stopped',
    });
  });

  test('each of the ten filter conditions selects the vehicles it describes', async () => {
    const expected: Record<string, string[]> = {
      move: ['disabled', 'moving'],
      stop: ['expired', 'idle', 'motion', 'stopped'],
      engine_on: ['disabled', 'idle', 'moving'],
      engine_off: ['expired', 'motion', 'nodevice', 'offline', 'stopped'],
      online: ['disabled', 'expired', 'idle', 'motion', 'moving', 'stopped'],
      offline: ['nodevice', 'offline'],
      park: ['expired', 'motion', 'stopped'],
      idle: ['idle'],
      expired: ['expired'],
      inactive: ['disabled'],
    };
    for (const [state, want] of Object.entries(expected)) {
      expect({ state, keys: keys(await list(`?state=${state}`)) }).toEqual({ state, keys: want.sort() });
    }
  });

  test('the popup gets the ten options from the api, five rows of two', async () => {
    const body = (await get('/vehicles/states').expect(200)).body;
    const right = body.rows.map((r: { right: { key: string } }) => r.right.key);
    const left = body.rows.map((r: { left: { key: string } }) => r.left.key);
    expect(right).toEqual(['move', 'engine_on', 'online', 'park', 'expired']);
    expect(left).toEqual(['stop', 'engine_off', 'offline', 'idle', 'inactive']);
    expect(body.rows[0].right).toMatchObject({ labelAr: 'متحرك', supported: true });
  });

  test('several conditions add up, and an unknown one is rejected', async () => {
    expect(keys(await list('?state=idle,expired')).sort()).toEqual(['expired', 'idle']);
    expect(keys(await list('?state=idle&state=inactive')).sort()).toEqual(['disabled', 'idle']);
    await get('/vehicles?state=flying').expect(400);
  });

  test('last contact is measured in seconds', async () => {
    expect(keys(await list('?seenToSeconds=60')).sort()).toEqual(['disabled', 'expired', 'idle', 'motion', 'moving', 'stopped']);
    expect(keys(await list('?seenFromSeconds=1800')).sort()).toEqual(['nodevice', 'offline']);
    await get('/vehicles?seenFromSeconds=1800&seenToSeconds=60').expect(400);
  });

  test('free text and fields=live', async () => {
    expect(keys(await list('?q=PLT-3'))).toEqual(['idle']);
    const live = await list('?fields=live&q=PLT-3');
    expect(Object.keys(live[0]).sort()).toEqual(
      ['driver', 'groupId', 'heading', 'id', 'ignition', 'lastPositionAt', 'lat', 'lon', 'name', 'plate', 'speedKmh', 'status'].sort(),
    );
  });

  test('online and offline take minutes and add up', async () => {
    const fresh = ['disabled', 'expired', 'idle', 'motion', 'moving', 'stopped'];
    expect(keys(await list('?online=5')).sort()).toEqual(fresh);
    expect(keys(await list('?offline=30')).sort()).toEqual(['nodevice', 'offline']);
    // The platform's own example: online=0 and offline=60 together match nothing.
    expect(keys(await list('?online=0')).sort()).toEqual([]);
    expect(keys(await list('?online=0&offline=60')).sort()).toEqual([]);
    expect(keys(await list('?online=10&offline=0')).sort()).toEqual(fresh);
    expect((await get('/vehicles/table?online=5').expect(200)).body.total).toBe(6);
    expect(String((await get('/vehicles/export.csv?offline=30').expect(200)).text).trim().split('\r\n')).toHaveLength(3);
    await get('/vehicles?online=abc').expect(400);
    await get('/vehicles?offline=-1').expect(400);
  });

  test('the table pages, counts and sorts on the server', async () => {
    const page = (await get('/vehicles/table').expect(200)).body;
    expect(page).toMatchObject({ total: 8, page: 1, pageSize: 20, totalPages: 1 });
    expect(page.rows).toHaveLength(8);
    expect(typeof page.generatedAt).toBe('string');
    expect(page.rows[0]).toHaveProperty('imei');
    expect(page.rows[0]).toHaveProperty('batteryPct');
    expect(typeof page.rows[0].online).toBe('boolean');

    const byStatus = (await get('/vehicles/table?sort=status&dir=asc').expect(200)).body.rows;
    expect(byStatus.map((r: { status: string }) => r.status)).toEqual([
      'disabled', 'expired', 'offline', 'offline', 'moving', 'idle', 'stopped', 'stopped',
    ]);

    const filtered = (await get('/vehicles/table?state=park&pageSize=20').expect(200)).body;
    expect(filtered.total).toBe(3);

    await get('/vehicles/table?pageSize=33').expect(400);
    await get('/vehicles/table?sort=password').expect(400);
  });

  test('a page beyond the end still reports the total', async () => {
    await prisma.vehicle.createMany({ data: Array.from({ length: 25 }, (_, i) => ({ name: `حافلة ${i + 1}` })) });
    const first = (await get('/vehicles/table?page=1&pageSize=20').expect(200)).body;
    expect(first).toMatchObject({ total: 33, page: 1, pageSize: 20 });
    expect(first.rows).toHaveLength(20);
    const second = (await get('/vehicles/table?page=2&pageSize=20').expect(200)).body;
    expect(second.rows).toHaveLength(13);
    const beyond = (await get('/vehicles/table?page=9&pageSize=20').expect(200)).body;
    expect(beyond.rows).toHaveLength(0);
    expect(beyond.total).toBe(33);
    await prisma.vehicle.deleteMany({ where: { name: { startsWith: 'حافلة' } } });
  });

  test('the export is a CSV of the same filter, with a BOM and the chosen columns', async () => {
    const res = await get('/vehicles/export.csv').expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('attachment; filename="vehicles-');
    const text = String(res.text ?? res.body);
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text.trim().split('\r\n')).toHaveLength(9); // header + 8 vehicles
    expect(text).toContain('"الاسم","IMEI","متصل","آخر اتصال","انتهاء الشريحة"');

    const narrow = String((await get('/vehicles/export.csv?columns=name,status&lang=en').expect(200)).text);
    expect(narrow.trim().split('\r\n')[0]).toBe('"Name","Status"');
    expect(narrow.trim().split('\r\n')).toHaveLength(9);

    const onlyDisabled = String((await get('/vehicles/export.csv?state=inactive').expect(200)).text);
    expect(onlyDisabled.trim().split('\r\n')).toHaveLength(2);
  });

  test('groups: create with members, search, rename and set the membership', async () => {
    const created = await post('/vehicles/groups', { name: 'الرياض', vehicleIds: [id.moving, id.stopped] }).expect(201);
    expect(created.body).toMatchObject({ name: 'الرياض', memberCount: 2 });
    expect(created.body.memberIds.sort()).toEqual([id.moving, id.stopped].sort());
    const groupId = created.body.id;

    expect((await get('/vehicles/groups').expect(200)).body).toHaveLength(1);
    expect((await get('/vehicles/groups?q=ريا').expect(200)).body).toHaveLength(1);
    expect((await get('/vehicles/groups?q=جدة').expect(200)).body).toHaveLength(0);
    expect((await get('/vehicles/groups?hasMembers=with').expect(200)).body).toHaveLength(1);
    expect((await get('/vehicles/groups?hasMembers=without').expect(200)).body).toHaveLength(0);
    expect((await get(`/vehicles/groups?vehicleIds=${id.moving}`).expect(200)).body).toHaveLength(1);
    expect((await get(`/vehicles/groups?vehicleIds=${id.idle}`).expect(200)).body).toHaveLength(0);

    // Same name with extra spaces or different case is still the same name.
    await post('/vehicles/groups', { name: '  الرياض  ' }).expect(409);
    await post('/vehicles/groups', { name: 'أخرى', vehicleIds: ['3f1a6f0e-0d3d-4f4f-9f0e-111111111111'] }).expect(400);
    // 403 for a viewer, not 401: the session is valid, the account may not write.
    await post('/vehicles/groups', { name: 'ممنوعة' }, viewer).expect(403);

    const renamed = await request(app.getHttpServer()).patch(`/vehicles/groups/${groupId}`).set(auth)
      .send({ name: 'الرياض الشمالية' }).expect(200);
    expect(renamed.body.name).toBe('الرياض الشمالية');

    const members = await request(app.getHttpServer()).put(`/vehicles/groups/${groupId}/members`).set(auth)
      .send({ vehicleIds: [id.idle] }).expect(200);
    expect(members.body).toMatchObject({ memberCount: 1 });
    expect(members.body.memberIds).toEqual([id.idle]);
    expect((await get(`/vehicles/${id.moving}`).expect(200)).body.groupId).toBeNull();
    expect((await get(`/vehicles/${id.idle}`).expect(200)).body.groupId).toBe(groupId);
  });

  test('groups: the forwarding settings save one field or both, and only an admin may change them', async () => {
    const group = (await get('/vehicles/groups').expect(200)).body[0];
    const patchSettings = (body: object, as = auth) =>
      request(app.getHttpServer()).patch(`/vehicles/groups/${group.id}/settings`).set(as).send(body);

    const both = await patchSettings({ entity: '  PB  ', electronEnabled: true }).expect(200);
    expect(both.body).toMatchObject({ entity: 'PB', electronEnabled: true });

    // The switch on its own: a single tap must not have to resend the label.
    const switchedOff = await patchSettings({ electronEnabled: false }).expect(200);
    expect(switchedOff.body).toMatchObject({ entity: 'PB', electronEnabled: false });

    // An empty label clears it rather than storing a blank that looks like a value.
    const cleared = await patchSettings({ entity: '' }).expect(200);
    expect(cleared.body.entity).toBeNull();
    expect(cleared.body.electronEnabled).toBe(false);

    await patchSettings({ entity: 'x'.repeat(61) }).expect(400);
    await patchSettings({ electronEnabled: 'yes' }).expect(400);
    await patchSettings({ electronEnabled: true }, viewer).expect(403);
    await request(app.getHttpServer()).patch('/vehicles/groups/3f1a6f0e-0d3d-4f4f-9f0e-111111111111/settings')
      .set(auth).send({ electronEnabled: true }).expect(404);

    // The list carries both fields, because the screen draws them from it.
    const listed = (await get('/vehicles/groups').expect(200)).body.find((g: { id: string }) => g.id === group.id);
    expect(listed).toMatchObject({ entity: null, electronEnabled: false });
  });

  test('a vehicle joins a group from its own record, and the list filters by it', async () => {
    const group = (await get('/vehicles/groups').expect(200)).body[0];
    await request(app.getHttpServer()).patch(`/vehicles/${id.moving}`).set(auth)
      .send({ groupId: group.id }).expect(200);
    expect((await get(`/vehicles/${id.moving}`).expect(200)).body.groupName).toBe('الرياض الشمالية');
    expect(keys(await list(`?groupId=${group.id}`)).sort()).toEqual(['idle', 'moving']);
    expect(keys(await list('?groupId=none'))).toHaveLength(6);
    await get('/vehicles?groupId=not-a-group').expect(400);
  });

  test('the old dialog can still save the group by name', async () => {
    const patched = await request(app.getHttpServer()).patch(`/vehicles/${id.stopped}`).set(auth)
      .send({ groupName: '  جدة  ' }).expect(200);
    expect(patched.body.groupName).toBe('جدة');
    expect(patched.body.groupId).toEqual(expect.any(String));
    // The same name again reuses the group instead of making a second one.
    const again = await request(app.getHttpServer()).patch(`/vehicles/${id.offline}`).set(auth)
      .send({ groupName: 'جدة' }).expect(200);
    expect(again.body.groupId).toBe(patched.body.groupId);
    // A blank name takes the vehicle out of its group.
    const cleared = await request(app.getHttpServer()).patch(`/vehicles/${id.stopped}`).set(auth)
      .send({ groupName: null }).expect(200);
    expect(cleared.body).toMatchObject({ groupId: null, groupName: null });
    await prisma.vehicleGroup.deleteMany({ where: { name: 'جدة' } });
  });

  test('the groups call takes the vehicle filter, so the counts follow it', async () => {
    const group = (await get('/vehicles/groups').expect(200)).body[0];
    const moving = (await get('/vehicles/groups?state=move').expect(200)).body;
    expect(moving).toHaveLength(1);
    expect(moving[0]).toMatchObject({ id: group.id, memberCount: 2, matchedCount: 1 });
    // The group holds one moving vehicle and one idling one: nothing parked, nothing offline.
    expect((await get('/vehicles/groups?state=park').expect(200)).body).toHaveLength(0);
    expect((await get('/vehicles/groups?state=offline&grouped=1').expect(200)).body).toHaveLength(0);
    // The same last-contact filter narrows the group counts too.
    expect((await get('/vehicles/groups?online=5').expect(200)).body[0]).toMatchObject({ matchedCount: 2 });
    expect((await get('/vehicles/groups?offline=30').expect(200)).body).toHaveLength(0);
    // Size filters read the whole membership.
    expect((await get('/vehicles/groups?minVehicles=3').expect(200)).body).toHaveLength(0);
    expect((await get('/vehicles/groups?maxVehicles=1').expect(200)).body).toHaveLength(0);
    await get('/vehicles/groups?state=flying').expect(400);
  });

  test('deleting a group leaves its vehicles, and the route does not fall through to :id', async () => {
    const group = (await get('/vehicles/groups').expect(200)).body[0];
    await request(app.getHttpServer()).delete(`/vehicles/groups/${group.id}`).set(auth).expect(204);
    expect((await get('/vehicles/groups').expect(200)).body).toEqual([]);
    const rows = await list();
    expect(rows).toHaveLength(8);
    expect(rows.every((v: { groupId: string | null }) => v.groupId === null)).toBe(true);
    // /vehicles/groups must not be parsed as a vehicle id.
    await get('/vehicles/groups').expect(200);
    await get('/vehicles/table').expect(200);
    await get('/vehicles/export.csv').expect(200);
    await get('/vehicles/not-a-uuid').expect(400);
    await get('/vehicles/groups/3f1a6f0e-0d3d-4f4f-9f0e-222222222222').expect(404);
  });

  test('the table preferences are per user, cleaned on save', async () => {
    expect((await get('/preferences/vehicles-table').expect(200)).body).toEqual({
      columns: ['name', 'imei', 'online', 'lastSeen', 'simExpires'],
      sort: 'name', dir: 'asc', pageSize: 20,
    });
    const saved = await request(app.getHttpServer()).put('/preferences/vehicles-table').set(auth)
      .send({ columns: ['name', 'nope', 'status'], sort: 'status', dir: 'desc', pageSize: 100, junk: 1 }).expect(200);
    expect(saved.body).toEqual({ columns: ['name', 'status'], sort: 'status', dir: 'desc', pageSize: 100 });
    expect((await get('/preferences/vehicles-table').expect(200)).body).toEqual(saved.body);

    const empty = await request(app.getHttpServer()).put('/preferences/vehicles-table').set(auth)
      .send({ columns: [], pageSize: 7 }).expect(200);
    expect(empty.body.pageSize).toBe(20);
    expect(empty.body.columns.length).toBeGreaterThan(0);

    // The viewer has their own defaults, untouched by the admin's save.
    expect((await get('/preferences/vehicles-table', viewer).expect(200)).body.pageSize).toBe(20);
  });

  test('switching a device off turns its vehicle inactive everywhere', async () => {
    await request(app.getHttpServer()).patch(`/devices/${deviceId.stopped}`).set(auth)
      .send({ enabled: false }).expect(200);
    expect((await get(`/vehicles/${id.stopped}`).expect(200)).body.status).toBe('disabled');
    expect(keys(await list('?state=inactive')).sort()).toEqual(['disabled', 'stopped']);
    const table = (await get('/vehicles/table?state=inactive').expect(200)).body;
    expect(table.total).toBe(2);
    await request(app.getHttpServer()).patch(`/devices/${deviceId.stopped}`).set(auth)
      .send({ enabled: true }).expect(200);
    expect((await get(`/vehicles/${id.stopped}`).expect(200)).body.status).toBe('stopped');
  });
});

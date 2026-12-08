import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { PrismaClient } from '@awcit/db';

process.env.JWT_SECRET = 'test-secret-test-secret';
// The camera FTP password is stored encrypted, so the api needs its key in the environment.
process.env.FTP_SECRET_KEY = 'test-ftp-key-not-a-real-secret';
const run = process.env.DATABASE_URL ? describe : describe.skip;

/** The vehicle dialog tabs: services, sensors, expenses and cameras. */
run('vehicle dialog tabs', () => {
  const prisma = new PrismaClient();
  let app: INestApplication;
  let auth: { Authorization: string };
  let viewer: { Authorization: string };
  let vehicleId: string;

  const get = (path: string, as = auth) => request(app.getHttpServer()).get(path).set(as);
  const post = (path: string, body: object, as = auth) => request(app.getHttpServer()).post(path).set(as).send(body);
  const patch = (path: string, body: object, as = auth) => request(app.getHttpServer()).patch(path).set(as).send(body);
  const put = (path: string, body: object, as = auth) => request(app.getHttpServer()).put(path).set(as).send(body);
  const del = (path: string, as = auth) => request(app.getHttpServer()).delete(path).set(as);

  beforeAll(async () => {
    await prisma.vehicleCamera.deleteMany();
    await prisma.cameraModel.deleteMany();
    await prisma.vehicleService.deleteMany();
    await prisma.vehicleExpense.deleteMany();
    await prisma.expenseType.deleteMany();
    await prisma.vehicleSensor.deleteMany();
    await prisma.setting.deleteMany();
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
      (await request(app.getHttpServer()).post('/auth/login').send({ email, password: 'pw-123456' })).body.token as string;
    auth = { Authorization: `Bearer ${await login('admin@awcit.test')}` };
    viewer = { Authorization: `Bearer ${await login('viewer@awcit.test')}` };

    const vehicle = await post('/vehicles', { name: 'شاحنة الصيانة', plate: 'SRV-1' }).expect(201);
    vehicleId = vehicle.body.id;
  });

  afterAll(async () => { await app.close(); await prisma.$disconnect(); });

  test('services: add, list with search, sort and paging, then edit and delete', async () => {
    const oil = await post(`/vehicles/${vehicleId}/services`, { name: 'تغيير زيت', expiresAt: '2026-12-31' }).expect(201);
    expect(oil.body).toMatchObject({ name: 'تغيير زيت', expired: false, vehicleId, expiryType: 'odometer' });
    const old = await post(`/vehicles/${vehicleId}/services`, { name: 'فحص دوري', expiresAt: '2020-01-01' }).expect(201);
    expect(old.body.expired).toBe(true);
    const open = await post(`/vehicles/${vehicleId}/services`, { name: 'بدون تاريخ' }).expect(201);
    expect(open.body).toMatchObject({ expiresAt: null, expired: false });

    const list = (await get(`/vehicles/${vehicleId}/services`).expect(200)).body;
    expect(list).toMatchObject({ total: 3, page: 1, pageSize: 20, totalPages: 1 });
    expect(list.items.map((s: { name: string }) => s.name)).toEqual(['بدون تاريخ', 'تغيير زيت', 'فحص دوري']);

    expect((await get(`/vehicles/${vehicleId}/services?q=زيت`).expect(200)).body.total).toBe(1);
    const byExpiry = (await get(`/vehicles/${vehicleId}/services?sort=expiresAt&dir=desc`).expect(200)).body;
    expect(byExpiry.items[0].expiresAt).toContain('2026-12-31');
    expect(byExpiry.items[2].expiresAt).toBeNull();

    const renamed = await patch(`/vehicles/${vehicleId}/services/${oil.body.id}`, { name: 'تغيير زيت وفلتر' }).expect(200);
    expect(renamed.body.name).toBe('تغيير زيت وفلتر');
    expect(renamed.body.expiresAt).toContain('2026-12-31');

    await del(`/vehicles/${vehicleId}/services/${old.body.id}`).expect(204);
    expect((await get(`/vehicles/${vehicleId}/services`).expect(200)).body.total).toBe(2);

    // Unknown vehicle, unknown service, a viewer and a bad date are all refused.
    await post('/vehicles/3f1a6f0e-0d3d-4f4f-9f0e-111111111111/services', { name: 'x' }).expect(404);
    await del(`/vehicles/${vehicleId}/services/3f1a6f0e-0d3d-4f4f-9f0e-111111111111`).expect(404);
    await post(`/vehicles/${vehicleId}/services`, { name: 'x' }, viewer).expect(401);
    await post(`/vehicles/${vehicleId}/services`, { name: 'x', expiresAt: 'ليس تاريخ' }).expect(400);
  });

  test('services: the dialog fields, and the odometer snapshot taken when the row is added', async () => {
    await prisma.vehicle.update({
      where: { id: vehicleId },
      data: { lastAttributes: { totalOdometerM: 68574430, engineHours: 1511.2267 } },
    });
    const full = await post(`/vehicles/${vehicleId}/services`, {
      name: 'صيانة كاملة',
      expiryType: 'engineHours',
      period: 'كل 250 ساعة',
      lastServiceAt: '2026-11-01',
      departureEventCapture: 'خروج',
      renewAfterExpiry: true,
      allowExpiredValue: true,
      description: 'تغيير زيت وفلاتر',
      email: 'shop@awcit.test',
    }).expect(201);
    expect(full.body).toMatchObject({
      expiryType: 'engineHours',
      period: 'كل 250 ساعة',
      lastServiceAt: '2026-11-01',
      departureEventCapture: 'خروج',
      renewAfterExpiry: true,
      allowExpiredValue: true,
      description: 'تغيير زيت وفلاتر',
      email: 'shop@awcit.test',
      // Read off the vehicle when the service was added: 68574430 m is 68574.43 km.
      currentOdometer: 68574.43,
      currentEngineHours: 1511.2267,
    });

    // The snapshots are not editable, and an unknown expiry type is refused.
    const edited = await patch(`/vehicles/${vehicleId}/services/${full.body.id}`, {
      currentOdometer: 1, currentEngineHours: 1, period: 'كل 300 ساعة',
    }).expect(200);
    expect(edited.body).toMatchObject({ period: 'كل 300 ساعة', currentOdometer: 68574.43, currentEngineHours: 1511.2267 });
    await post(`/vehicles/${vehicleId}/services`, { name: 'x', expiryType: 'weekly' }).expect(400);

    await prisma.vehicleService.deleteMany({ where: { vehicleId, name: 'صيانة كاملة' } });
  });

  test('sensors: a new vehicle starts with the eight defaults, and the tab is a plain list', async () => {
    const seeded = (await get(`/vehicles/${vehicleId}/sensors`).expect(200)).body;
    expect(seeded.total).toBe(8);
    expect(seeded.items.map((s: { name: string }) => s.name)).toContain('عداد المسافات');

    const added = await post(`/vehicles/${vehicleId}/sensors`, { name: 'حرارة المحرك', template: 'المحرك' }).expect(201);
    expect(added.body).toMatchObject({ vehicleId, name: 'حرارة المحرك', template: 'المحرك' });
    await post(`/vehicles/${vehicleId}/sensors`, { name: 'حرارة المحرك' }).expect(409);

    expect((await get(`/vehicles/${vehicleId}/sensors?q=حرارة`).expect(200)).body.total).toBe(1);
    const byName = (await get(`/vehicles/${vehicleId}/sensors?sort=name&dir=desc`).expect(200)).body;
    expect(byName.items.length).toBe(9);

    const renamed = await patch(`/vehicles/${vehicleId}/sensors/${added.body.id}`, { name: 'حرارة الزيت' }).expect(200);
    expect(renamed.body).toMatchObject({ name: 'حرارة الزيت', template: 'المحرك' });

    await del(`/vehicles/${vehicleId}/sensors/${added.body.id}`).expect(204);
    expect((await get(`/vehicles/${vehicleId}/sensors`).expect(200)).body.total).toBe(8);
    await del(`/vehicles/${vehicleId}/sensors/3f1a6f0e-0d3d-4f4f-9f0e-111111111111`).expect(404);
    await post(`/vehicles/${vehicleId}/sensors`, { name: 'x' }, viewer).expect(401);
  });

  test('expenses: the total is computed by the api, filters work, and the currency comes from settings', async () => {
    const fuel = await post('/expense-types', { name: 'وقود' }).expect(201);
    await post('/expense-types', { name: 'وقود' }).expect(409);
    await post('/expense-types', { name: 'إطارات' }).expect(201);
    expect((await get('/expense-types').expect(200)).body.total).toBe(2);

    const first = await post(`/vehicles/${vehicleId}/expenses`, {
      name: 'تعبئة ديزل', spentAt: '2026-11-30', typeId: fuel.body.id,
      quantity: 40, unitCost: 2.35, supplier: 'محطة الرياض', buyer: 'سالم',
      invoiceNumber: 'INV-1001', notes: 'تعبئة كامل',
      // A client-sent total is ignored: the api multiplies the two numbers itself.
      total: 1,
    }).expect(201);
    expect(first.body).toMatchObject({
      name: 'تعبئة ديزل',
      spentAt: '2026-11-30',
      quantity: '40.00',
      unitCost: '2.35',
      total: '94.00',
      type: { id: fuel.body.id, name: 'وقود' },
      supplier: 'محطة الرياض',
      buyer: 'سالم',
      invoiceNumber: 'INV-1001',
    });
    await post(`/vehicles/${vehicleId}/expenses`, {
      name: 'إطار خلفي', spentAt: '2026-10-02', quantity: 1, unitCost: 850,
    }).expect(201);

    const list = (await get(`/vehicles/${vehicleId}/expenses`).expect(200)).body;
    expect(list).toMatchObject({ total: 2, currency: 'SAR' });
    // Newest day first by default.
    expect(list.items[0].name).toBe('تعبئة ديزل');

    expect((await get(`/vehicles/${vehicleId}/expenses?q=INV-1001`).expect(200)).body.total).toBe(1);
    expect((await get(`/vehicles/${vehicleId}/expenses?q=محطة`).expect(200)).body.total).toBe(1);
    expect((await get(`/vehicles/${vehicleId}/expenses?typeId=${fuel.body.id}`).expect(200)).body.total).toBe(1);
    expect((await get(`/vehicles/${vehicleId}/expenses?from=2026-11-01&to=2026-11-30`).expect(200)).body.total).toBe(1);
    expect((await get(`/vehicles/${vehicleId}/expenses?from=2026-10-01&to=2026-10-31`).expect(200)).body.total).toBe(1);
    const byTotal = (await get(`/vehicles/${vehicleId}/expenses?sort=total&dir=desc`).expect(200)).body;
    expect(byTotal.items[0].name).toBe('إطار خلفي');

    // Editing a number recomputes the total from the stored value of the other.
    const edited = await patch(`/vehicles/${vehicleId}/expenses/${first.body.id}`, { quantity: 41 }).expect(200);
    expect(edited.body).toMatchObject({ quantity: '41.00', unitCost: '2.35', total: '96.35' });

    // The platform's money is a setting, and the list reports the one in use.
    expect((await get('/settings/currency').expect(200)).body).toEqual({ currency: 'SAR' });
    expect((await put('/settings/currency', { currency: 'egp' }).expect(200)).body).toEqual({ currency: 'EGP' });
    expect((await get(`/vehicles/${vehicleId}/expenses`).expect(200)).body.currency).toBe('EGP');
    expect((await put('/settings/currency', { currency: 'SAR' }).expect(200)).body).toEqual({ currency: 'SAR' });
    await put('/settings/currency', { currency: 'ريال' }).expect(400);
    await put('/settings/currency', { currency: 'EGP' }, viewer).expect(401);

    // A type in use can be deleted: the expense keeps its numbers and loses the label.
    await del(`/expense-types/${fuel.body.id}`).expect(204);
    const orphan = (await get(`/vehicles/${vehicleId}/expenses?q=تعبئة`).expect(200)).body.items[0];
    expect(orphan).toMatchObject({ total: '96.35', type: null });

    await del(`/vehicles/${vehicleId}/expenses/${first.body.id}`).expect(204);
    expect((await get(`/vehicles/${vehicleId}/expenses`).expect(200)).body.total).toBe(1);
    await post(`/vehicles/${vehicleId}/expenses`, { name: 'x', quantity: -1, unitCost: 1 }).expect(400);
    await post(`/vehicles/${vehicleId}/expenses`, { name: 'x', quantity: 1 }, viewer).expect(401);
    await post(`/vehicles/${vehicleId}/expenses`, { name: 'x', quantity: 1, unitCost: 1, typeId: '3f1a6f0e-0d3d-4f4f-9f0e-111111111111' }).expect(400);
  });

  test('cameras: a catalogue model, linking it to the vehicle, and the guards', async () => {
    const model = await post('/camera-models', { name: 'كاميرا أمامية' }).expect(201);
    expect(model.body).toMatchObject({ name: 'كاميرا أمامية', cameraCount: 0 });
    await post('/camera-models', { name: 'كاميرا أمامية' }).expect(409);
    await post('/camera-models', { name: 'كاميرا خلفية' }).expect(201);

    expect((await get('/camera-models').expect(200)).body).toMatchObject({ total: 2 });
    expect((await get('/camera-models?q=خلفية').expect(200)).body.total).toBe(1);

    const linked = await post(`/vehicles/${vehicleId}/cameras`, { cameraModelId: model.body.id, name: 'أمامية' }).expect(201);
    expect(linked.body).toMatchObject({
      cameraModelId: model.body.id, modelName: 'كاميرا أمامية', name: 'أمامية', showPiece: false, hasFtpPassword: false,
    });
    // The same camera on the same vehicle is refused, and so is an unknown model.
    await post(`/vehicles/${vehicleId}/cameras`, { cameraModelId: model.body.id, name: 'أمامية' }).expect(409);
    await post(`/vehicles/${vehicleId}/cameras`, { cameraModelId: '3f1a6f0e-0d3d-4f4f-9f0e-111111111111' }).expect(404);

    const list = (await get(`/vehicles/${vehicleId}/cameras`).expect(200)).body;
    expect(list).toMatchObject({ total: 1, totalPages: 1 });
    expect(list.items[0].modelName).toBe('كاميرا أمامية');
    expect((await get(`/vehicles/${vehicleId}/cameras?q=أمام`).expect(200)).body.total).toBe(1);
    expect((await get(`/vehicles/${vehicleId}/cameras?q=لا يوجد`).expect(200)).body.total).toBe(0);

    // A model in use cannot be deleted, and the count shows why.
    expect((await get('/camera-models?q=أمامية').expect(200)).body.items[0].cameraCount).toBe(1);
    await del(`/camera-models/${model.body.id}`).expect(409);

    await del(`/vehicles/${vehicleId}/cameras/${linked.body.id}`).expect(204);
    expect((await get(`/vehicles/${vehicleId}/cameras`).expect(200)).body.total).toBe(0);
    await del(`/camera-models/${model.body.id}`).expect(204);
    expect((await get('/camera-models').expect(200)).body.total).toBe(1);

    // A viewer can read but not write.
    await get('/camera-models', viewer).expect(200);
    await post('/camera-models', { name: 'x' }, viewer).expect(401);
  });

  test('cameras: showPiece and the FTP login, whose password never comes back', async () => {
    const model = await post('/camera-models', { name: 'كاميرا مقطورة' }).expect(201);
    const camera = await post(`/vehicles/${vehicleId}/cameras`, {
      cameraModelId: model.body.id, name: 'مقطورة', showPiece: true,
      ftpUsername: 'cam-user', ftpPassword: 'super-secret-1',
    }).expect(201);
    expect(camera.body).toMatchObject({ showPiece: true, ftpUsername: 'cam-user', hasFtpPassword: true });
    // The password is write-only: no field of the response carries it.
    const serialized = JSON.stringify(camera.body);
    expect(serialized).not.toContain('super-secret-1');
    expect(Object.keys(camera.body)).not.toContain('ftpPassword');
    expect(Object.keys(camera.body)).not.toContain('ftpPasswordEnc');

    // It is stored encrypted, so the column does not hold the clear password either.
    const stored = await prisma.vehicleCamera.findUnique({ where: { id: camera.body.id } });
    expect(stored?.ftpPasswordEnc).toBeTruthy();
    expect(stored?.ftpPasswordEnc).not.toContain('super-secret-1');

    const listed = (await get(`/vehicles/${vehicleId}/cameras`).expect(200)).body.items[0];
    expect(listed).toMatchObject({ hasFtpPassword: true, showPiece: true });
    expect(JSON.stringify(listed)).not.toContain('super-secret-1');

    // The tab searches the FTP user name too.
    expect((await get(`/vehicles/${vehicleId}/cameras?q=cam-user`).expect(200)).body.total).toBe(1);

    const edited = await patch(`/vehicles/${vehicleId}/cameras/${camera.body.id}`, { showPiece: false, ftpUsername: 'cam-2' }).expect(200);
    expect(edited.body).toMatchObject({ showPiece: false, ftpUsername: 'cam-2', hasFtpPassword: true });

    // An empty password clears the stored one.
    const cleared = await patch(`/vehicles/${vehicleId}/cameras/${camera.body.id}`, { ftpPassword: '' }).expect(200);
    expect(cleared.body.hasFtpPassword).toBe(false);

    await patch(`/vehicles/${vehicleId}/cameras/3f1a6f0e-0d3d-4f4f-9f0e-111111111111`, { showPiece: true }).expect(404);
    await patch(`/vehicles/${vehicleId}/cameras/${camera.body.id}`, { showPiece: true }, viewer).expect(401);

    await del(`/vehicles/${vehicleId}/cameras/${camera.body.id}`).expect(204);
    await del(`/camera-models/${model.body.id}`).expect(204);
  });
});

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
 * /tasks: the screen behind «المهام».
 *
 * What this holds: the pickup address is the one field refused and it is refused in Arabic; a task
 * carries every field the platform's form has and stores a cleared box as nothing; the table filters
 * by car and by state and searches; an edit replaces the task and can move its state; a group counts
 * its tasks and deleting it leaves them; the import lands the rows of the platform's own file and
 * reports the line it refused; and a viewer may read the screen but may not change it.
 */
run('tasks', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let admin: { Authorization: string };
  let viewer: { Authorization: string };
  let carA = '';
  let carB = '';
  const TASK = 'مهمة اختبار التكامل';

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

    await prisma.task.deleteMany({ where: { title: { startsWith: TASK } } });
    await prisma.taskGroup.deleteMany({ where: { name: { startsWith: TASK } } });
    await prisma.user.deleteMany({ where: { email: { in: ['tasks-admin@awcit.test', 'tasks-viewer@awcit.test'] } } });
    await prisma.vehicle.deleteMany({ where: { name: { in: ['tasks car A', 'tasks car B'] } } });

    await prisma.user.create({ data: { email: 'tasks-admin@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'admin' } });
    await prisma.user.create({ data: { email: 'tasks-viewer@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'viewer' } });
    const [a, b] = await Promise.all([
      prisma.vehicle.create({ data: { name: 'tasks car A' } }),
      prisma.vehicle.create({ data: { name: 'tasks car B' } }),
    ]);
    carA = a.id; carB = b.id;

    admin = auth(sessionToken((await login('tasks-admin@awcit.test'))));
    viewer = auth(sessionToken((await login('tasks-viewer@awcit.test'))));
  });

  afterAll(async () => {
    await prisma.task.deleteMany({ where: { title: { startsWith: TASK } } });
    await prisma.taskGroup.deleteMany({ where: { name: { startsWith: TASK } } });
    await prisma.vehicle.deleteMany({ where: { id: { in: [carA, carB] } } });
    await prisma.user.deleteMany({ where: { email: { in: ['tasks-admin@awcit.test', 'tasks-viewer@awcit.test'] } } });
    await app.close();
  });

  it('refuses an empty pickup address, in Arabic', async () => {
    const res = await request(app.getHttpServer()).post('/tasks').set(admin).send({ title: TASK, pickupAddress: '  ' }).expect(400);
    expect(JSON.stringify(res.body)).toContain('عنوان الاستلام مطلوب');
  });

  it('creates a task with every field the form has, and stores a cleared box as nothing', async () => {
    const res = await request(app.getHttpServer())
      .post('/tasks').set(admin)
      .send({
        title: TASK, vehicleId: carA, invoiceNo: '  ', priority: 'high', kind: 'pickup_delivery',
        pickupAddress: 'الرياض', pickupAt: '2026-12-22T09:30:00.000Z', pickupLat: 24.71, pickupLon: 46.67,
        autoStatus: true, deliveryAddress: '  ', comment: ' ', status: 'done',
      })
      .expect(201);
    expect(res.body.title).toBe(TASK);
    expect(res.body.vehicleName).toBe('tasks car A');
    expect(res.body.invoiceNo).toBeNull();
    expect(res.body.deliveryAddress).toBeNull();
    expect(res.body.comment).toBeNull();
    expect(res.body.priority).toBe('high');
    expect(res.body.autoStatus).toBe(true);
    // A new task is «مهمة جديدة», whatever the body said: the status control belongs to the edit form.
    expect(res.body.status).toBe('new');
  });

  it('filters by car and by state, and searches the title', async () => {
    const created = await request(app.getHttpServer())
      .post('/tasks').set(admin).send({ title: `${TASK} B`, vehicleId: carB, pickupAddress: 'جدة' }).expect(201);
    await request(app.getHttpServer()).patch(`/tasks/${created.body.id}/status`).set(admin).send({ status: 'in_progress' }).expect(204);

    const byCar = await request(app.getHttpServer()).get(`/tasks?vehicleIds=${carB}`).set(admin).expect(200);
    expect(byCar.body.rows.map((r: { id: string }) => r.id)).toContain(created.body.id);

    const byState = await request(app.getHttpServer()).get('/tasks?statuses=in_progress').set(admin).expect(200);
    expect(byState.body.rows.every((r: { status: string }) => r.status === 'in_progress')).toBe(true);

    const bySearch = await request(app.getHttpServer()).get(`/tasks?q=${encodeURIComponent(`${TASK} B`)}`).set(admin).expect(200);
    expect(bySearch.body.rows).toHaveLength(1);
  });

  it('edits the whole task, including its state', async () => {
    const created = await request(app.getHttpServer())
      .post('/tasks').set(admin).send({ title: `${TASK} edit`, pickupAddress: 'الدمام' }).expect(201);
    const edited = await request(app.getHttpServer())
      .patch(`/tasks/${created.body.id}`).set(admin)
      .send({ title: `${TASK} edit`, pickupAddress: 'الخبر', status: 'failed', priority: 'low' })
      .expect(200);
    expect(edited.body.pickupAddress).toBe('الخبر');
    expect(edited.body.status).toBe('failed');
    expect(edited.body.priority).toBe('low');
  });

  it('counts a group\'s tasks, and leaves them unfiled when the group goes', async () => {
    const group = await request(app.getHttpServer()).post('/tasks/groups').set(admin).send({ name: `${TASK} group` }).expect(201);
    const created = await request(app.getHttpServer())
      .post('/tasks').set(admin).send({ title: `${TASK} grouped`, pickupAddress: 'الرياض', groupId: group.body.id }).expect(201);
    expect(created.body.groupName).toBe(`${TASK} group`);

    const list = await request(app.getHttpServer()).get('/tasks/groups').set(admin).expect(200);
    expect(list.body.find((g: { id: string }) => g.id === group.body.id).taskCount).toBe(1);

    await request(app.getHttpServer()).delete(`/tasks/groups/${group.body.id}`).set(admin).expect(204);
    const after = await request(app.getHttpServer()).get(`/tasks/${created.body.id}`).set(admin).expect(200);
    expect(after.body.groupId).toBeNull();
  });

  it('imports the platform\'s own file, matches the car by name, and reports the refused line', async () => {
    const csv = [
      'العنوان,جهاز,الحالة,أفضلية,رقم الفاتورة,عنوان الاستلام,وقت الاستلام,عنوان التسليم,موعد التسليم,تعليق,مجموعة المهام',
      `${TASK} imported,tasks car B,المهمة قيد التقدم,أولوية عالية,INV-9,الرياض,2026-12-22 09:30,,,ملاحظة,${TASK} import group`,
      `${TASK} refused,,,,,,,,,,`,
    ].join('\r\n');
    const res = await request(app.getHttpServer()).post('/tasks/import').set(admin).send({ csv, hasHeader: true }).expect(201);
    expect(res.body.created).toBe(1);
    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0]).toMatchObject({ line: 3, message: 'عنوان الاستلام مطلوب' });

    const saved = await prisma.task.findFirst({ where: { title: `${TASK} imported` }, include: { vehicle: true, group: true } });
    expect(saved?.vehicle?.name).toBe('tasks car B');
    expect(saved?.group?.name).toBe(`${TASK} import group`);
    expect(saved?.status).toBe('in_progress');
    expect(saved?.priority).toBe('high');
  });

  it('lets a viewer read the screen and refuses every write', async () => {
    await request(app.getHttpServer()).get('/tasks').set(viewer).expect(200);
    await request(app.getHttpServer()).post('/tasks').set(viewer).send({ pickupAddress: 'الرياض' }).expect(403);
    await request(app.getHttpServer()).post('/tasks/import').set(viewer).send({ csv: 'العنوان,عنوان الاستلام\nx,الرياض' }).expect(403);
  });

  it('deletes a task and leaves the car in place', async () => {
    const created = await request(app.getHttpServer())
      .post('/tasks').set(admin).send({ title: `${TASK} delete`, pickupAddress: 'الرياض', vehicleId: carA }).expect(201);
    await request(app.getHttpServer()).delete(`/tasks/${created.body.id}`).set(admin).expect(204);
    await request(app.getHttpServer()).get(`/tasks/${created.body.id}`).set(admin).expect(404);
    await request(app.getHttpServer()).get(`/vehicles/${carA}`).set(admin).expect(200);
  });
});

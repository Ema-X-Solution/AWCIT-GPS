import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { CommandsService } from '../src/commands/commands.service';
import { createTestPrisma } from './support/test-database';
import { sessionToken } from './session-token';

// Read when the api config is built, which happens on the dynamic import below.
process.env.JWT_SECRET = 'test-secret-test-secret';
process.env.TRACCAR_URL = 'http://traccar.test:8082';
process.env.TRACCAR_TOKEN = 'test-token';

const run = process.env.DATABASE_URL ? describe : describe.skip;

/**
 * /commands: sending a command to a device, and the log of what was sent.
 *
 * What this holds: the four statuses the gateway's answer maps to, that an offline device is a queued
 * command rather than an error, that one device's refusal does not take the rest of the batch with it,
 * that a device Traccar never registered cannot be sent to at all, and that sending is the
 * administrator's while reading the log is not.
 */
run('commands', () => {
  const prisma = createTestPrisma();
  let app: INestApplication;
  let admin: { Authorization: string };
  let viewer: { Authorization: string };
  let linked = '';
  let unlinked = '';
  let disabled = '';
  const EMAILS = ['commands-admin@awcit.test', 'commands-viewer@awcit.test'];
  const IMEIS = ['356938035643001', '356938035643002', '356938035643003'];

  /** What the fake gateway answers next, and what it was asked. */
  let answer: { status: number; body: unknown } | { throw: true } = { status: 200, body: {} };
  let calls: { url: string; body: any }[] = [];
  const realFetch = global.fetch;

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

    // A gateway that answers what the test says, and remembers what it was asked. Nothing leaves the
    // process: the suite never talks to a real Traccar.
    global.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(init.body) : null;
      calls.push({ url, body });
      if ('throw' in answer) throw new TypeError('fetch failed');
      if (url.includes('/api/reports/events')) return new Response('[]', { status: 200 });
      return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status });
    }) as typeof fetch;

    await prisma.user.deleteMany({ where: { email: { in: EMAILS } } });
    await prisma.device.deleteMany({ where: { imei: { in: IMEIS } } });
    await prisma.user.create({ data: { email: EMAILS[0], passwordHash: await hashPassword('pw-123456'), role: 'admin' } });
    await prisma.user.create({ data: { email: EMAILS[1], passwordHash: await hashPassword('pw-123456'), role: 'viewer' } });
    const [a, b, c] = await Promise.all([
      prisma.device.create({ data: { imei: IMEIS[0], route: 'gateway', traccarDeviceId: 501, traccarUniqueId: IMEIS[0] } }),
      prisma.device.create({ data: { imei: IMEIS[1], route: 'direct' } }),
      prisma.device.create({ data: { imei: IMEIS[2], route: 'gateway', traccarDeviceId: 502, enabled: false } }),
    ]);
    linked = a.id; unlinked = b.id; disabled = c.id;

    admin = auth(sessionToken((await login(EMAILS[0]))));
    viewer = auth(sessionToken((await login(EMAILS[1]))));
  });

  beforeEach(() => { calls = []; answer = { status: 200, body: {} }; });

  afterAll(async () => {
    global.fetch = realFetch;
    await prisma.scheduledCommand.deleteMany({ where: { createdByEmail: { in: EMAILS } } });
    await prisma.commandReply.deleteMany({ where: { deviceId: { in: [linked, unlinked, disabled] } } });
    await prisma.deviceCommand.deleteMany({ where: { deviceId: { in: [linked, unlinked, disabled] } } });
    await prisma.device.deleteMany({ where: { imei: { in: IMEIS } } });
    await prisma.user.deleteMany({ where: { email: { in: EMAILS } } });
    await app.close();
  });

  it('records a command the gateway wrote to a connected device', async () => {
    const res = await request(app.getHttpServer())
      .post('/commands').set(admin)
      .send({ deviceIds: [linked], kind: 'custom', text: 'getinfo' });
    expect(res.status).toBe(201);
    expect(res.body.rows).toHaveLength(1);
    expect(res.body.rows[0]).toMatchObject({ status: 'sent', payload: 'getinfo', attempts: 1, channel: 'gprs' });
    expect(res.body.rows[0].createdByEmail).toBe(EMAILS[0]);
    // The gateway was asked for a custom command on the GPRS channel, with the text unchanged.
    expect(calls[0].url).toContain('/api/commands/send');
    expect(calls[0].body).toMatchObject({ deviceId: 501, type: 'custom', textChannel: false, attributes: { data: 'getinfo' } });
  });

  it('keeps a command for an offline device instead of failing it', async () => {
    answer = { status: 202, body: { id: 91, deviceId: 501 } };
    const res = await request(app.getHttpServer())
      .post('/commands').set(admin)
      .send({ deviceIds: [linked], kind: 'photo', side: 'both' });
    expect(res.status).toBe(201);
    expect(res.body.rows[0]).toMatchObject({ status: 'queued', payload: 'camreq:1,3' });
    const row = await prisma.deviceCommand.findUnique({ where: { id: res.body.rows[0].id } });
    expect(Number(row?.queuedCommandId)).toBe(91);
  });

  it('reports a refusal when the device is away and the queue was switched off', async () => {
    answer = { status: 400, body: {} };
    const res = await request(app.getHttpServer())
      .post('/commands').set(admin)
      .send({ deviceIds: [linked], kind: 'custom', text: 'getinfo', queueWhenOffline: false });
    expect(res.body.rows[0].status).toBe('failed');
    expect(res.body.rows[0].traccarResponse).toContain('غير متصل');
    // And the gateway was told not to queue it.
    expect(calls[0].body.attributes).toMatchObject({ noQueue: true });
  });

  it('fails the device Traccar never registered, and does not call the gateway for it', async () => {
    const res = await request(app.getHttpServer())
      .post('/commands').set(admin)
      .send({ deviceIds: [unlinked], kind: 'custom', text: 'getinfo' });
    expect(res.body.rows[0].status).toBe('failed');
    expect(res.body.rows[0].traccarResponse).toContain('غير مربوط بتراكر');
    expect(calls).toHaveLength(0);
  });

  it('sends to the devices it can and says which it could not, in one batch', async () => {
    const res = await request(app.getHttpServer())
      .post('/commands').set(admin)
      .send({ deviceIds: [linked, unlinked], kind: 'custom', text: 'getinfo' });
    expect(res.body.rows).toHaveLength(2);
    expect(res.body.rows.map((r: any) => r.status).sort()).toEqual(['failed', 'sent']);
  });

  it('records a gateway that could not be reached, without inventing a send', async () => {
    answer = { throw: true };
    const res = await request(app.getHttpServer())
      .post('/commands').set(admin)
      .send({ deviceIds: [linked], kind: 'custom', text: 'getinfo' });
    expect(res.body.rows[0].status).toBe('failed');
    expect(res.body.rows[0].traccarResponse).toContain('لم يصل رد');
  });

  it('refuses text the gateway would send as bytes', async () => {
    const res = await request(app.getHttpServer())
      .post('/commands').set(admin)
      .send({ deviceIds: [linked], kind: 'custom', text: '1234' });
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('refuses a send with no device, and a kind that is not built', async () => {
    expect((await request(app.getHttpServer()).post('/commands').set(admin).send({ deviceIds: [], kind: 'custom', text: 'x' })).status).toBe(400);
    expect((await request(app.getHttpServer()).post('/commands').set(admin).send({ deviceIds: [linked], kind: 'video' })).status).toBe(400);
  });

  it('lets a viewer read the log but not send', async () => {
    expect((await request(app.getHttpServer()).get('/commands').set(viewer)).status).toBe(200);
    const refused = await request(app.getHttpServer())
      .post('/commands').set(viewer).send({ deviceIds: [linked], kind: 'custom', text: 'getinfo' });
    expect(refused.status).toBe(403);
  });

  it('returns the log newest first, with the device named', async () => {
    const res = await request(app.getHttpServer()).get('/commands?limit=5').set(admin);
    expect(res.status).toBe(200);
    expect(res.body.rows.length).toBeGreaterThan(0);
    expect(res.body.rows[0].imei).toBe(IMEIS[0]);
    const times = res.body.rows.map((r: any) => new Date(r.createdAt).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });
  /**
   * The answer a device gave, and which command it answers.
   *
   * A codec 12 frame carries no command id, so the link is device and time: the newest command that
   * device was given within the window. What is held here is that the newest wins, that an answer
   * outside the window is kept but not pinned to anything, and that a command that already answered
   * does not answer twice.
   */
  describe('an answer from the device', () => {
    const commands = () => new CommandsService(prisma as any, {} as any);

    // The suites above leave their own commands on the same device, some of them sent moments ago.
    // A reply is linked to the newest command within the window, so those leftovers would answer
    // instead of the ones built here. Clear this device's commands and replies first; the chain of
    // cases inside this describe still depends on each other.
    beforeAll(async () => {
      await prisma.commandReply.deleteMany({ where: { deviceId: linked } });
      await prisma.deviceCommand.deleteMany({ where: { deviceId: linked } });
    });

    const command = async (at: Date, status = 'sent') =>
      prisma.deviceCommand.create({
        data: { deviceId: linked, kind: 'custom', payload: 'getinfo', channel: 'gprs', status, createdAt: at },
      });

    const reply = async (at: Date) =>
      prisma.commandReply.create({
        data: { deviceId: linked, imei: IMEIS[0], text: 'getinfo: OK', receivedAt: at, rawAttributes: { result: 'getinfo: OK' } },
      });

    // A reply is linked to the newest command still waiting within the window, so a command a
    // previous case left behind would answer instead of the one built here. Clear those first; the
    // case that follows still relies on what this one created.
    const clearPending = () =>
      prisma.deviceCommand.deleteMany({
        where: { deviceId: linked, status: { in: ['sent', 'queued', 'delivered'] } },
      });

    it('is linked to the newest command within the window', async () => {
      const older = await command(new Date(Date.now() - 6 * 60 * 1000));
      const newer = await command(new Date(Date.now() - 2 * 60 * 1000));
      const row = await reply(new Date());
      const out = await commands().linkReply(row.id);
      expect(out?.commandId).toBe(newer.id);
      const [a, b] = await Promise.all([
        prisma.deviceCommand.findUnique({ where: { id: older.id } }),
        prisma.deviceCommand.findUnique({ where: { id: newer.id } }),
      ]);
      expect(b).toMatchObject({ status: 'answered', replyText: 'getinfo: OK' });
      expect(a?.replyText).toBeNull();
      expect(a?.status).toBe('sent');
    });

    it('is kept, and left unlinked, when no command was sent in the window', async () => {
      await clearPending();
      const stale = await command(new Date(Date.now() - 40 * 60 * 1000));
      const row = await reply(new Date());
      expect(await commands().linkReply(row.id)).toBeNull();
      const [kept, untouched] = await Promise.all([
        prisma.commandReply.findUnique({ where: { id: row.id } }),
        prisma.deviceCommand.findUnique({ where: { id: stale.id } }),
      ]);
      expect(kept).toMatchObject({ text: 'getinfo: OK', commandId: null });
      expect(untouched?.status).toBe('sent');
    });

    it('does not answer a command that failed, and does not answer one twice', async () => {
      await clearPending();
      await command(new Date(Date.now() - 60 * 1000), 'failed');
      const row = await reply(new Date());
      expect(await commands().linkReply(row.id)).toBeNull();

      const answered = await command(new Date(Date.now() - 30 * 1000));
      const first = await reply(new Date());
      expect((await commands().linkReply(first.id))?.commandId).toBe(answered.id);
      const second = await reply(new Date());
      expect(await commands().linkReply(second.id)).toBeNull();
      const still = await prisma.deviceCommand.findUnique({ where: { id: answered.id } });
      expect(still?.replyText).toBe('getinfo: OK');
    });

    it('shows the answer on the command it belongs to', async () => {
      const res = await request(app.getHttpServer()).get('/commands?limit=50').set(admin);
      const row = res.body.rows.find((r: any) => r.status === 'answered');
      expect(row).toMatchObject({ replyText: 'getinfo: OK' });
      expect(row.replyAt).toBeTruthy();
    });
  });

  /**
   * «إضافة الجدول الزمني»: a command saved with a time.
   *
   * What is held here: the row is stored with the command frozen on it, the table reads it back soonest
   * first, cancelling keeps the row out of the table, and a viewer cannot create one - a schedule sends
   * to a device with nobody watching, which is the administrator's call.
   */
  describe('a scheduled command', () => {
    const at = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    // «يوميًا» is the default case: a time of day, no instant. `runAt` only belongs to «الوقت بالضبط».
    const make = (over: Record<string, unknown> = {}) => ({
      deviceIds: [linked], kind: 'custom', text: 'getinfo',
      recurrence: 'daily', time: '08:00', timezone: 'Africa/Cairo', ...over,
    });

    it('stores the command with its time and shows it in the table', async () => {
      const res = await request(app.getHttpServer()).post('/commands/schedules').set(admin).send(make());
      expect(res.status).toBe(201);
      expect(res.body.row).toMatchObject({ kind: 'custom', text: 'getinfo', recurrence: 'daily', status: 'pending', deviceCount: 1 });
      const list = await request(app.getHttpServer()).get('/commands/schedules').set(admin);
      expect(list.status).toBe(200);
      expect(list.body.rows.some((r: any) => r.id === res.body.row.id)).toBe(true);
      // The device is on no vehicle of the viewer's, so the row is not theirs to read.
      const theirs = await request(app.getHttpServer()).get('/commands/schedules').set(viewer);
      expect(theirs.body.rows.some((r: any) => r.id === res.body.row.id)).toBe(false);
      // The schedule itself never called the gateway: it waits for its time.
      expect(calls).toHaveLength(0);
    });

    it('refuses a schedule with no time, no device, or a kind it cannot send', async () => {
      // A daily rule without its time, an exact one without its instant, an hourly one without its minute.
      expect((await request(app.getHttpServer()).post('/commands/schedules').set(admin).send(make({ time: undefined }))).status).toBe(400);
      expect((await request(app.getHttpServer()).post('/commands/schedules').set(admin).send(make({ recurrence: 'exact' }))).status).toBe(400);
      expect((await request(app.getHttpServer()).post('/commands/schedules').set(admin).send(make({ recurrence: 'hourly' }))).status).toBe(400);
      expect((await request(app.getHttpServer()).post('/commands/schedules').set(admin).send(make({ deviceIds: [] }))).status).toBe(400);
      expect((await request(app.getHttpServer()).post('/commands/schedules').set(admin).send(make({ kind: 'video' }))).status).toBe(400);
    });

    it('saves «باستمرار» with its minute, due within the hour', async () => {
      const before = Date.now();
      const res = await request(app.getHttpServer()).post('/commands/schedules').set(admin)
        .send(make({ recurrence: 'hourly', minute: 15, time: undefined }));
      expect(res.status).toBe(201);
      expect(res.body.row).toMatchObject({ recurrence: 'hourly', status: 'pending' });
      expect(res.body.row.plan).toMatchObject({ minute: 15 });
      const due = new Date(res.body.row.runAt).getTime();
      // The first run is the next :15 on the operator's clock, so never more than an hour away.
      expect(due).toBeGreaterThan(before);
      expect(due - before).toBeLessThanOrEqual(60 * 60 * 1000);
    });

    it('saves «الوقت بالضبط» at the instant it was given', async () => {
      const res = await request(app.getHttpServer()).post('/commands/schedules').set(admin)
        .send(make({ recurrence: 'exact', runAt: at, time: undefined }));
      expect(res.status).toBe(201);
      expect(new Date(res.body.row.runAt).toISOString()).toBe(at);
      expect(res.body.row.plan).toBeNull();
    });

    it('is the administrator\'s to create, and anyone\'s to read', async () => {
      expect((await request(app.getHttpServer()).post('/commands/schedules').set(viewer).send(make())).status).toBe(403);
      expect((await request(app.getHttpServer()).get('/commands/schedules').set(viewer)).status).toBe(200);
    });

    it('leaves the table when it is cancelled, and stays out of it', async () => {
      const created = await request(app.getHttpServer()).post('/commands/schedules').set(admin).send(make());
      const id = created.body.row.id;
      expect((await request(app.getHttpServer()).delete(`/commands/schedules/${id}`).set(admin)).status).toBe(200);
      const list = await request(app.getHttpServer()).get('/commands/schedules').set(admin);
      expect(list.body.rows.some((r: any) => r.id === id)).toBe(false);
    });
  });

});

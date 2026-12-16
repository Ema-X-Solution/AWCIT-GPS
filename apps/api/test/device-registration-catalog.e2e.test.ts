import { execFileSync } from 'node:child_process';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { WsAdapter } from '@nestjs/platform-ws';
import path from 'node:path';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { PrismaClient, createPrisma } from '@awcit/db';

process.env.JWT_SECRET = 'test-secret-test-secret';
const run = process.env.AWCIT_TEST_DATABASE_URL || process.env.DATABASE_URL ? describe : describe.skip;
const repoRoot = path.resolve(__dirname, '../../..');

/**
 * Registering a device from the catalog row, through the real api and a real PostgreSQL.
 *
 * The case this exists for: "Concox GT02" is published twice, as a gt02 device and as a gt06 one. The
 * activation screen lists the row the operator picked, and the protocol is a separate choice, so the
 * pair has to travel together - the gt06 row with the gt06 protocol. Sending the gt02 row's id under
 * the gt06 protocol is a device registered against the wrong decoder, and the api has to refuse it
 * rather than store it and hope.
 */
run('registering a device from the device catalog', () => {
  const prisma: PrismaClient = createPrisma();
  let app: INestApplication;
  let auth: { Authorization: string };
  let gt02RowId: string;
  let gt06RowId: string;
  const EMAIL = 'catalog@awcit.test';
  const IMEIS = ['869300000000801', '869300000000802', '869300000000803', '869300000000804'];

  beforeAll(async () => {
    // The order a deployment runs in: the registry is projected first, then the published list.
    const dbUrl = process.env.DATABASE_URL!;
    execFileSync(process.execPath, [path.join(repoRoot, 'scripts/db/sync-protocols.mjs'), '--db', dbUrl, '--apply'], { cwd: repoRoot, encoding: 'utf8' });
    execFileSync(process.execPath, [path.join(repoRoot, 'scripts/db/import-device-catalog.mjs'), '--db', dbUrl, '--apply'], { cwd: repoRoot, encoding: 'utf8' });

    const rows = await prisma.deviceModelCatalog.findMany({ where: { displayName: 'Concox GT02' }, select: { id: true, protocolId: true } });
    gt02RowId = rows.find((r) => r.protocolId === 'gt02')!.id;
    gt06RowId = rows.find((r) => r.protocolId === 'gt06')!.id;
    expect(gt02RowId).not.toBe(gt06RowId);

    await prisma.position.deleteMany({ where: { device: { imei: { in: IMEIS } } } });
    await prisma.deviceIdentifier.deleteMany({ where: { device: { imei: { in: IMEIS } } } });
    await prisma.device.deleteMany({ where: { imei: { in: IMEIS } } });
    await prisma.user.deleteMany({ where: { email: EMAIL } });
    await prisma.user.create({ data: { email: EMAIL, passwordHash: await hashPassword('pw-123456'), role: 'admin' } });

    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();
    const login = (await request(app.getHttpServer()).post('/auth/login').send({ email: EMAIL, password: 'pw-123456' })).body.token as string;
    auth = { Authorization: `Bearer ${login}` };
  }, 240000);

  afterAll(async () => {
    await prisma.position.deleteMany({ where: { device: { imei: { in: IMEIS } } } });
    await prisma.deviceIdentifier.deleteMany({ where: { device: { imei: { in: IMEIS } } } });
    await prisma.device.deleteMany({ where: { imei: { in: IMEIS } } });
    await prisma.user.deleteMany({ where: { email: EMAIL } });
    await prisma.$disconnect();
    await app?.close();
  }, 120000);

  it('offers both protocols for one published name, each with its own catalog row', async () => {
    const catalog = (await request(app.getHttpServer()).get('/device-catalog?q=concox%20gt02').set(auth).expect(200)).body;
    const gt06 = catalog.items.find((i: { protocolId: string }) => i.protocolId === 'gt06');
    const gt02 = catalog.items.find((i: { protocolId: string }) => i.protocolId === 'gt02');
    expect(gt06.alsoPublishedUnder).toEqual([{ protocolId: 'gt02', modelId: gt02RowId, available: false }]);
    expect(gt02.alsoPublishedUnder).toEqual([{ protocolId: 'gt06', modelId: gt06RowId, available: true }]);
  });

  it('registers the gt06 device with the gt06 row', async () => {
    const created = await request(app.getHttpServer()).post('/devices').set(auth)
      .send({ imei: IMEIS[0], protocol: 'gt06', modelId: gt06RowId })
      .expect(201);
    expect(created.body.modelId).toBe(gt06RowId);
    expect(created.body.model).toBe('Concox GT02');
    expect(created.body.protocol).toBe('gt06');
    expect(created.body.route).toBe('gateway');
  });

  it('refuses the gt02 row for a gt06 device, and says which protocol the row belongs to', async () => {
    const refused = await request(app.getHttpServer()).post('/devices').set(auth)
      .send({ imei: IMEIS[1], protocol: 'gt06', modelId: gt02RowId })
      .expect(400);
    expect(refused.body.message).toContain('gt02');
    // Nothing was written: a refused registration leaves no device behind.
    expect(await prisma.device.count({ where: { imei: IMEIS[1] } })).toBe(0);
  });

  it('does not present a replayed ten-day-old fix as the connection time', async () => {
    // What replay does: a record whose fix time is ten days old reaches us now. The connection
    // happened now; the fix happened ten days ago. A screen that reads one clock for both shows a
    // device as connected ten days ago - or as a live device that never moved.
    const device = await request(app.getHttpServer()).post('/devices').set(auth)
      .send({ imei: IMEIS[2], protocol: 'gt06', modelId: gt06RowId })
      .expect(201);
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 3600 * 1000);
    await prisma.position.create({
      data: {
        deviceId: device.body.id,
        ts: tenDaysAgo,
        lat: 31.2,
        lon: 29.9,
        speedKmh: 0,
        heading: 0,
        altitude: 10,
        gpsValid: true,
        attributes: {},
        fingerprint: 'replayed-old-fix-' + device.body.id,
        receivedAt: new Date(),
      },
    });

    const state = (await request(app.getHttpServer()).get(`/devices/${device.body.id}/first-contact`).set(auth).expect(200)).body;
    // The device connected now, and the fix it carried is ten days old.
    expect(new Date(state.firstReceivedAt).getTime()).toBeGreaterThan(Date.now() - 120000);
    expect(new Date(state.firstFixAt).getTime()).toBeLessThan(Date.now() - 9 * 24 * 3600 * 1000);
    expect(new Date(state.firstFixReceivedAt).getTime()).toBeGreaterThan(Date.now() - 120000);
    expect(state.secondsSinceRegistration).toBeLessThan(120);
  });

  it('refuses a row that names no protocol at all', async () => {
    const unlinked = await prisma.deviceModelCatalog.findFirst({ where: { protocolId: null }, select: { id: true } });
    const refused = await request(app.getHttpServer()).post('/devices').set(auth)
      .send({ imei: '869300000000804', protocol: 'gt06', modelId: unlinked!.id })
      .expect(400);
    expect(refused.body.message).toContain('names no protocol');
  });
});

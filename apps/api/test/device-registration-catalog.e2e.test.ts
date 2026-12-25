import { execFileSync } from 'node:child_process';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { WsAdapter } from '@nestjs/platform-ws';
import path from 'node:path';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { sessionToken } from './session-token';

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
  const prisma: PrismaClient = createTestPrisma();
  let app: INestApplication;
  let auth: { Authorization: string };
  let gt02RowId: string;
  let gt06RowId: string;
  const EMAIL = 'catalog@awcit.test';
  const IMEIS = [
    '869300000000801', '869300000000802', '869300000000803', '869300000000804',
    '869300000000805', '869300000000806', '869300000000807', '869300000000808', '869300000000809',
    '869300000000810', '869300000000811', '869300000000812', '869300000000813',
  ];

  beforeAll(async () => {
    // The order a deployment runs in: the registry is projected first, then the published list.
    const dbUrl = process.env.DATABASE_URL!;
    execFileSync(process.execPath, [path.join(repoRoot, 'scripts/db/sync-protocols.mjs'), '--db', dbUrl, '--apply'], { cwd: repoRoot, encoding: 'utf8' });
    execFileSync(process.execPath, [path.join(repoRoot, 'scripts/db/import-device-catalog.mjs'), '--db', dbUrl, '--apply'], { cwd: repoRoot, encoding: 'utf8' });

    const rows = await prisma.deviceModelCatalog.findMany({ where: { displayName: 'Concox GT02' }, select: { id: true, protocolId: true } });
    gt02RowId = rows.find((r) => r.protocolId === 'gt02')!.id;
    gt06RowId = rows.find((r) => r.protocolId === 'gt06')!.id;
    expect(gt02RowId).not.toBe(gt06RowId);

    // Positions are keyed by device id, not through a relation, so the ids come first.
    const ids = (await prisma.device.findMany({ where: { imei: { in: IMEIS } }, select: { id: true } })).map((d) => d.id);
    await prisma.position.deleteMany({ where: { deviceId: { in: ids } } });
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
    const login = sessionToken((await request(app.getHttpServer()).post('/auth/login').send({ email: EMAIL, password: 'pw-123456' }))) as string;
    auth = { Authorization: `Bearer ${login}` };
  }, 240000);

  afterAll(async () => {
    // Positions are keyed by device id, not through a relation, so the ids come first.
    const ids = (await prisma.device.findMany({ where: { imei: { in: IMEIS } }, select: { id: true } })).map((d) => d.id);
    await prisma.position.deleteMany({ where: { deviceId: { in: ids } } });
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

  /**
   * One position row, shaped the way `PositionWriter` stores it: a live record carries the moment its
   * connection delivered it (`liveReceivedAt`), a replayed one carries none.
   *
   * This is a fixture for the endpoint's mapping, not the proof of where a row came from. That proof is
   * `apps/ingest/test/position-origin.e2e.test.ts`, which drives the writer and the replay job on
   * PostgreSQL and reads back what they stored.
   */
  const position = (deviceId: string, fields: { ts: Date; receivedAt: Date; source: 'live' | 'replay' | 'unknown'; gpsValid?: boolean; lat?: number; lon?: number; liveReceivedAt?: Date | null }) =>
    prisma.position.create({
      data: {
        deviceId,
        ts: fields.ts,
        lat: fields.lat ?? 31.2,
        lon: fields.lon ?? 29.9,
        speedKmh: 0,
        heading: 0,
        altitude: 10,
        gpsValid: fields.gpsValid ?? true,
        attributes: {},
        fingerprint: `p-${deviceId}-${fields.ts.getTime()}-${fields.source}-${fields.gpsValid ?? true}`,
        receivedAt: fields.receivedAt,
        recordSource: fields.source,
        liveReceivedAt: fields.liveReceivedAt !== undefined
          ? fields.liveReceivedAt
          : fields.source === 'live' ? fields.receivedAt : null,
      },
    });

  const firstContact = async (deviceId: string) =>
    (await request(app.getHttpServer()).get(`/devices/${deviceId}/first-contact`).set(auth).expect(200)).body;

  it('does not call a replayed position a live connection, however fresh its fix time', async () => {
    // The case a gap between the times cannot catch: replay of a position two minutes old.
    const created = await request(app.getHttpServer()).post('/devices').set(auth)
      .send({ imei: IMEIS[2], protocol: 'gt06', modelId: gt06RowId }).expect(201);
    const now = new Date();
    await position(created.body.id, { ts: new Date(now.getTime() - 120_000), receivedAt: now, source: 'replay' });

    const state = await firstContact(created.body.id);
    expect(state.firstReplayedReceivedAt).not.toBeNull();
    expect(state.firstLiveReceivedAt).toBeNull();
    expect(state.hasValidFix).toBe(false);
    expect(state.hasHistoricalFixOnly).toBe(true);
  });

  it('calls a live device that uploads hour-old positions a live connection', async () => {
    // The other side of the same coin: a real connection whose records are an hour old.
    const created = await request(app.getHttpServer()).post('/devices').set(auth)
      .send({ imei: IMEIS[3], protocol: 'gt06', modelId: gt06RowId }).expect(201);
    const now = new Date();
    await position(created.body.id, { ts: new Date(now.getTime() - 3_600_000), receivedAt: now, source: 'live' });

    const state = await firstContact(created.body.id);
    expect(state.firstLiveReceivedAt).not.toBeNull();
    expect(state.hasValidFix).toBe(true);
    expect(new Date(state.firstFixAt).getTime()).toBeLessThan(now.getTime() - 3_000_000);
  });

  it('keeps replay with a valid fix apart from a live connection that has none yet', async () => {
    const created = await request(app.getHttpServer()).post('/devices').set(auth)
      .send({ imei: IMEIS[4], protocol: 'gt06', modelId: gt06RowId }).expect(201);
    const now = new Date();
    // A live record without a fix, and a replayed record with one.
    await position(created.body.id, { ts: now, receivedAt: now, source: 'live', gpsValid: false });
    await position(created.body.id, { ts: new Date(now.getTime() - 86_400_000), receivedAt: now, source: 'replay', gpsValid: true });

    const before = await firstContact(created.body.id);
    expect(before.firstLiveReceivedAt).not.toBeNull();
    expect(before.hasValidFix).toBe(false);
    expect(before.hasHistoricalFixOnly).toBe(true);

    // Then the live device sends a valid fix: the activation is complete.
    await position(created.body.id, { ts: new Date(now.getTime() + 60_000), receivedAt: new Date(now.getTime() + 60_000), source: 'live', gpsValid: true });
    const after = await firstContact(created.body.id);
    expect(after.hasValidFix).toBe(true);
    expect(after.firstFixReceivedAt).not.toBeNull();
  });

  it('refuses a concurrent PATCH and POST on the same vehicle, and leaves one device on it', async () => {
    const [vehicleA, vehicleB] = await Promise.all(
      ['Patch truck A', 'Patch truck B'].map((name) => request(app.getHttpServer()).post('/vehicles').set(auth).send({ name }).expect(201)),
    );
    const parked = await request(app.getHttpServer()).post('/devices').set(auth)
      .send({ imei: '869300000000810', protocol: 'gt06', modelId: gt06RowId, vehicleId: vehicleA.body.id }).expect(201);

    // A PATCH moving a device onto a free vehicle and a POST creating one on the same vehicle, at the
    // same moment: the vehicle lock serialises them, so exactly one wins.
    const [patched, posted] = await Promise.all([
      request(app.getHttpServer()).patch(`/devices/${parked.body.id}`).set(auth).send({ vehicleId: vehicleB.body.id }),
      request(app.getHttpServer()).post('/devices').set(auth)
        .send({ imei: '869300000000811', protocol: 'gt06', modelId: gt06RowId, vehicleId: vehicleB.body.id }),
    ]);
    // The PATCH answers 200 when it wins, the POST answers 201; the loser is refused with 400.
    expect([patched.status, posted.status].sort()).toEqual([200, 400]);
    expect(await prisma.device.count({ where: { vehicleId: vehicleB.body.id } })).toBe(1);
    // Nothing half-applied: the loser left no device and no history pointing anywhere odd.
    expect(await prisma.device.count({ where: { imei: '869300000000811' } })).toBe(posted.status === 201 ? 1 : 0);
    // The winner is the only one on the vehicle, whichever it was.
    expect(patched.status === 200 || posted.status === 201).toBe(true);

    await prisma.device.updateMany({ where: { vehicleId: { in: [vehicleA.body.id, vehicleB.body.id] } }, data: { vehicleId: null } });
    await prisma.vehicle.deleteMany({ where: { id: { in: [vehicleA.body.id, vehicleB.body.id] } } });
  });

  it('stores an APN password encrypted, never returns it, and replaces it on an update', async () => {
    const previous = process.env.APN_SECRET;
    process.env.APN_SECRET = 'e2e-apn-key';
    try {
      const created = await request(app.getHttpServer()).post('/devices').set(auth)
        .send({
          imei: '869300000000807', protocol: 'gt06', modelId: gt06RowId,
          simNumber: '+201000000001', simIccid: '602010000000000001', simCarrier: 'Vodafone', simCountry: 'EG',
          apn: 'internet.vodafone.net', apnUsername: 'web', apnPassword: 'apn-secret-pw',
        })
        .expect(201);

      // The route answers with the fact, not the password.
      expect(created.body.hasApnPassword).toBe(true);
      expect(JSON.stringify(created.body)).not.toContain('apn-secret-pw');
      expect(created.body.apnPasswordCipher).toBeUndefined();
      expect(created.body.apn).toBe('internet.vodafone.net');

      const row = await prisma.device.findUniqueOrThrow({ where: { id: created.body.id }, select: { apnPasswordCipher: true } });
      expect(row.apnPasswordCipher).not.toBeNull();
      expect(row.apnPasswordCipher).not.toContain('apn-secret-pw');
      // It decrypts with the deployment's key, which is what configuring the device needs.
      const { decryptApnPassword } = await import('../src/devices/apn-secret');
      expect(decryptApnPassword(row.apnPasswordCipher!, 'e2e-apn-key')).toBe('apn-secret-pw');

      // The list does not carry it either.
      const list = await request(app.getHttpServer()).get('/devices').set(auth).expect(200);
      expect(JSON.stringify(list.body)).not.toContain('apn-secret-pw');

      // An update replaces the password, and the answer still says only that one is stored.
      const patched = await request(app.getHttpServer()).patch(`/devices/${created.body.id}`).set(auth)
        .send({ apnPassword: 'apn-second-pw' })
        .expect(200);
      expect(patched.body.hasApnPassword).toBe(true);
      expect(JSON.stringify(patched.body)).not.toContain('apn-second-pw');
      const after = await prisma.device.findUniqueOrThrow({ where: { id: created.body.id }, select: { apnPasswordCipher: true } });
      expect(after.apnPasswordCipher).not.toBe(row.apnPasswordCipher);
      expect(decryptApnPassword(after.apnPasswordCipher!, 'e2e-apn-key')).toBe('apn-second-pw');

      // Clearing it is explicit: the field goes, and the row stops claiming a password.
      const cleared = await request(app.getHttpServer()).patch(`/devices/${created.body.id}`).set(auth)
        .send({ apnPassword: null })
        .expect(200);
      expect(cleared.body.hasApnPassword).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.APN_SECRET;
      else process.env.APN_SECRET = previous;
    }
  });

  it('refuses a password when the deployment has no key, and still saves the rest of the SIM', async () => {
    const previous = process.env.APN_SECRET;
    delete process.env.APN_SECRET;
    try {
      const created = await request(app.getHttpServer()).post('/devices').set(auth)
        .send({ imei: '869300000000808', protocol: 'gt06', modelId: gt06RowId, simNumber: '+201000000002', apn: 'internet', apnPassword: 'apn-secret-pw' })
        .expect(400);
      expect(created.body.message).toContain('APN_SECRET');

      // Without the password the same registration goes through: the field is optional.
      const ok = await request(app.getHttpServer()).post('/devices').set(auth)
        .send({ imei: '869300000000808', protocol: 'gt06', modelId: gt06RowId, simNumber: '+201000000002', apn: 'internet' })
        .expect(201);
      expect(ok.body.hasApnPassword).toBe(false);
      expect(ok.body.simNumber).toBe('+201000000002');
    } finally {
      if (previous !== undefined) process.env.APN_SECRET = previous;
    }
  });

  it('deletes a device that holds an encrypted password and answers 204 with no body', async () => {
    const previous = process.env.APN_SECRET;
    process.env.APN_SECRET = 'e2e-apn-key';
    try {
      const created = await request(app.getHttpServer()).post('/devices').set(auth)
        .send({ imei: '869300000000806', protocol: 'gt06', modelId: gt06RowId, apn: 'internet', apnPassword: 'apn-delete-pw' })
        .expect(201);
      expect(created.body.hasApnPassword).toBe(true);

      // 204, and nothing in the body: the deleted row is the one carrying the ciphertext, so a delete
      // that echoed it would hand the password back on the way out.
      const deleted = await request(app.getHttpServer()).delete(`/devices/${created.body.id}`).set(auth).expect(204);
      expect(deleted.text).toBe('');
      expect(JSON.stringify(deleted.body)).not.toContain('apn-delete-pw');
      expect(await prisma.device.count({ where: { id: created.body.id } })).toBe(0);
      // A second delete is not a second success: the device is gone, and the answer says so.
      await request(app.getHttpServer()).delete(`/devices/${created.body.id}`).set(auth).expect(404);
    } finally {
      if (previous === undefined) delete process.env.APN_SECRET;
      else process.env.APN_SECRET = previous;
    }
  });

  it('reports the live confirmation as the first fix time, not the moment replay stored the row', async () => {
    const created = await request(app.getHttpServer()).post('/devices').set(auth)
      .send({ imei: '869300000000809', protocol: 'gt06', modelId: gt06RowId }).expect(201);
    const now = Date.now();
    const fixTs = new Date(now - 4 * 3_600_000);
    // The case the writer produces for replay-then-live: one row, stored by replay at 10:00, confirmed
    // by the device's own connection at 12:00. The two times are different facts.
    const replayedAt = new Date(now - 2 * 3_600_000);
    const liveAt = new Date(now - 30 * 60_000);
    await position(created.body.id, { ts: fixTs, receivedAt: replayedAt, source: 'replay', liveReceivedAt: liveAt });

    const state = await firstContact(created.body.id);
    expect(new Date(state.firstFixReceivedAt).getTime()).toBe(liveAt.getTime());
    expect(new Date(state.firstLiveReceivedAt).getTime()).toBe(liveAt.getTime());
    expect(new Date(state.firstReplayedReceivedAt).getTime()).toBe(replayedAt.getTime());
    expect(new Date(state.firstFixAt).getTime()).toBe(fixTs.getTime());
    expect(state.hasValidFix).toBe(true);
  });

  it('does not call a fix of unknown origin a replay', async () => {
    const created = await request(app.getHttpServer()).post('/devices').set(auth)
      .send({ imei: '869300000000812', protocol: 'gt06', modelId: gt06RowId }).expect(201);
    // A row from before positions carried an origin: the database default is `unknown`, and nobody can
    // say whether a live connection or replay wrote it.
    await prisma.position.create({
      data: {
        deviceId: created.body.id,
        ts: new Date(Date.now() - 3_600_000),
        lat: 31.2,
        lon: 29.9,
        speedKmh: 0,
        heading: 0,
        altitude: 10,
        gpsValid: true,
        attributes: {},
        fingerprint: `unknown-${created.body.id}`,
        receivedAt: new Date(Date.now() - 3_500_000),
      },
    });

    const state = await firstContact(created.body.id);
    expect(state.hasValidFix).toBe(false);
    expect(state.hasUnprovenFixOnly).toBe(true);
    // Not the same claim: nothing says replay wrote it.
    expect(state.hasHistoricalFixOnly).toBe(false);
  });

  it('refuses a row that names no protocol at all', async () => {
    const unlinked = await prisma.deviceModelCatalog.findFirst({ where: { protocolId: null }, select: { id: true } });
    const refused = await request(app.getHttpServer()).post('/devices').set(auth)
      .send({ imei: '869300000000804', protocol: 'gt06', modelId: unlinked!.id })
      .expect(400);
    expect(refused.body.message).toContain('names no protocol');
  });
});

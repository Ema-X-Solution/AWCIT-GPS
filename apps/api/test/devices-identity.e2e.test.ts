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

/**
 * What an update may and may not touch.
 *
 * A device's identity is its identifier, and its route follows from its protocol. Correcting an
 * identifier is a feature of its own and is not implemented yet (it needs to retire the old
 * identifier row and keep the records it produced). Until it is, `PATCH /devices/:id` must not be
 * able to change any of it, not even when the caller sends the fields anyway: the update DTO has no
 * such field and the global pipe strips what it does not declare.
 *
 * This test is the guard on that. If someone widens the DTO, it fails here rather than silently
 * re-pointing a device at a different identity, protocol, route or Traccar device.
 */
run('device update leaves identity, protocol, route and Traccar binding alone', () => {
  const prisma: PrismaClient = createTestPrisma();
  let app: INestApplication;
  let auth: { Authorization: string };
  let deviceId: string;
  const IMEI = '869300000000901';

  const patch = (id: string, body: object) =>
    request(app.getHttpServer()).patch(`/devices/${id}`).set(auth).send(body);

  beforeAll(async () => {
    await prisma.deviceIdentifier.deleteMany({ where: { device: { imei: IMEI } } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: { in: ['Identity truck', 'Other truck'] } } });
    await prisma.user.deleteMany({ where: { email: 'identity@awcit.test' } });
    await prisma.user.create({ data: { email: 'identity@awcit.test', passwordHash: await hashPassword('pw-123456'), role: 'admin' } });

    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();

    const login = sessionToken((await request(app.getHttpServer()).post('/auth/login').send({ email: 'identity@awcit.test', password: 'pw-123456' }))) as string;
    auth = { Authorization: `Bearer ${login}` };

    const created = await request(app.getHttpServer()).post('/devices').set(auth)
      .send({ imei: IMEI, protocol: 'gt06', model: 'GT06N' }).expect(201);
    deviceId = created.body.id;
    // A Traccar binding as the linker would leave it, so the test can prove PATCH cannot move it.
    await prisma.device.update({ where: { id: deviceId }, data: { traccarDeviceId: 4242 } });
  });

  afterAll(async () => {
    await prisma.deviceIdentifier.deleteMany({ where: { device: { imei: IMEI } } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: { in: ['Identity truck', 'Other truck'] } } });
    await prisma.user.deleteMany({ where: { email: 'identity@awcit.test' } });
    await prisma.$disconnect();
    await app?.close();
  });

  it('registers the device with the protocol it was given, and the route that protocol implies', async () => {
    const device = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(device.imei).toBe(IMEI);
    expect(device.protocol).toBe('gt06');
    expect(device.route).toBe('gateway');
  });

  it('changes the model and the vehicle, which is what the dialog is for', async () => {
    const vehicle = await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name: 'Identity truck', plate: 'ID-1' }).expect(201);
    await patch(deviceId, { model: 'GT06E', vehicleId: vehicle.body.id }).expect(200);
    const device = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(device.model).toBe('GT06E');
    expect(device.vehicleId).toBe(vehicle.body.id);
  });

  it('refuses to change the identifier even when the body carries one', async () => {
    await patch(deviceId, { imei: '869300000000902' }).expect(200);
    const device = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(device.imei).toBe(IMEI);
    const identifiers = await prisma.deviceIdentifier.findMany({ where: { deviceId } });
    expect(identifiers.map((r) => r.value)).toEqual([IMEI]);
    expect(identifiers.every((r) => r.retiredAt === null)).toBe(true);
  });

  it('refuses to change the protocol or the route even when the body carries them', async () => {
    await patch(deviceId, { protocol: 'teltonika', route: 'direct' }).expect(200);
    const device = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(device.protocol).toBe('gt06');
    expect(device.route).toBe('gateway');
  });

  it('refuses to change the Traccar binding even when the body carries it', async () => {
    await patch(deviceId, { traccarDeviceId: 9, traccarUniqueId: '869300000000902' }).expect(200);
    const device = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(device.traccarDeviceId).toBe(4242);
  });

  it('still keeps the identity when the model and the vehicle change in the same request', async () => {
    const other = await request(app.getHttpServer()).post('/vehicles').set(auth).send({ name: 'Other truck', plate: 'ID-2' }).expect(201);
    await patch(deviceId, {
      model: 'GT06N', vehicleId: other.body.id,
      imei: '869300000000903', protocol: 'teltonika', route: 'direct', traccarDeviceId: 1,
    }).expect(200);
    const device = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(device).toMatchObject({ imei: IMEI, protocol: 'gt06', route: 'gateway', traccarDeviceId: 4242, model: 'GT06N' });
    expect(device.vehicleId).toBe(other.body.id);
  });

  it('refuses a model that the catalog knows under another protocol', async () => {
    // FMB920 is a Teltonika. On a GT06 row it is a device registered against the wrong decoder, and
    // nothing downstream could tell afterwards, so it is refused instead of stored.
    const res = await patch(deviceId, { model: 'FMB920' }).expect(400);
    expect(res.body.message).toContain('teltonika');
    const device = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(device.model).not.toBe('FMB920');
  });

  it('refuses a protocol that is catalogued but not enabled', async () => {
    // gt02 is in Traccar's catalog (the registry knows 269 protocols) and this repository ships no
    // manifest for it, so it is catalogued and never enabled here: a device registered against it
    // would be a row that could never report.
    const res = await request(app.getHttpServer())
      .post('/devices').set(auth).send({ imei: '869300000000777', protocol: 'gt02' }).expect(400);
    expect(res.body.message).toContain('not enabled');
  });
});

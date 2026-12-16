import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { PrismaClient, createPrisma } from '@awcit/db';

process.env.JWT_SECRET = 'test-secret-test-secret';
// The deployment in this test publishes only the Teltonika port: activating a protocol whose port is
// not published has to be refused, and this is how that is measured.
process.env.PUBLISHED_DEVICE_PORTS = '5027';
const run = process.env.DATABASE_URL ? describe : describe.skip;
const repoRoot = path.resolve(__dirname, '../../..');

/**
 * Switching a protocol on and off.
 *
 * Two things this file exists to hold: an activation cannot succeed when the deployment could not
 * receive the devices it would enable, and a release (the catalog sync that runs on every deploy) can
 * never overwrite the decision an operator made.
 */
run('protocol activation', () => {
  const prisma: PrismaClient = createPrisma();
  let app: INestApplication;
  let admin: { Authorization: string };
  let viewer: { Authorization: string };
  const ADMIN = 'protocol-admin@awcit.test';
  const VIEWER = 'protocol-viewer@awcit.test';
  const DEVICE_IMEI = '869300000000950';

  beforeAll(async () => {
    await prisma.device.deleteMany({ where: { imei: DEVICE_IMEI } });
    await prisma.user.deleteMany({ where: { email: { in: [ADMIN, VIEWER] } } });
    await prisma.protocolStatusAudit.deleteMany({ where: { protocolId: 'gt06' } });
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'active', statusReason: null, statusChangedAt: null, statusChangedBy: null } });
    await prisma.protocol.update({ where: { id: 'teltonika' }, data: { operationalStatus: 'active', statusReason: null, statusChangedAt: null, statusChangedBy: null } });
    // An operator decision, taken before the release runs: the sync below must leave it alone. Done in
    // one process, in this order, so the guarantee is measured without a second script run.
    await prisma.protocol.update({
      where: { id: 'gt06' },
      data: { operationalStatus: 'suspended', statusReason: 'operator decision before the release' },
    });
    execFileSync(process.execPath, [path.join(repoRoot, 'scripts/db/sync-protocols.mjs'), '--db', process.env.DATABASE_URL!, '--apply'], { cwd: repoRoot, encoding: 'utf8' });
    await prisma.user.create({ data: { email: ADMIN, passwordHash: await hashPassword('pw-123456'), role: 'admin' } });
    await prisma.user.create({ data: { email: VIEWER, passwordHash: await hashPassword('pw-123456'), role: 'viewer' } });

    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();

    const login = async (email: string) => {
      const res = await request(app.getHttpServer()).post('/auth/login').send({ email, password: 'pw-123456' }).expect(200);
      return { Authorization: `Bearer ${res.body.token}` };
    };
    admin = await login(ADMIN);
    viewer = await login(VIEWER);
  });

  afterAll(async () => {
    await prisma.device.deleteMany({ where: { imei: DEVICE_IMEI } });
    await prisma.protocolStatusAudit.deleteMany({ where: { protocolId: 'gt06' } });
    await prisma.user.deleteMany({ where: { email: { in: [ADMIN, VIEWER] } } });
    await prisma.$disconnect();
    await app?.close();
  });

  const list = async () =>
    (await request(app.getHttpServer()).get('/protocol-activation').set(admin).expect(200)).body as Array<Record<string, unknown>>;

  it('shows each protocol with its technical facts, its operational status and whether it is reachable', async () => {
    const rows = await list();
    const ids = rows.map((r) => r.id).sort();
    expect(ids).toEqual(['gt06', 'teltonika']);
    const teltonika = rows.find((r) => r.id === 'teltonika')!;
    expect(teltonika).toMatchObject({
      decoder: 'awcit-ingest', route: 'direct', listenerPort: 5027, operationalStatus: 'active', receivable: true,
    });
    // gt06 is on 5023, which this deployment does not publish: the screen must say so rather than
    // offering a switch that would report success and leave the port closed.
    const gt06 = rows.find((r) => r.id === 'gt06')!;
    expect(gt06.receivable).toBe(false);
    expect(String(gt06.notReceivableReason)).toContain('5023');
  });

  it('refuses a viewer', async () => {
    await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(viewer).send({ status: 'suspended' }).expect(403);
  });

  it('refuses to activate a protocol this deployment cannot receive, and says why', async () => {
    // Suspended first, so this is an activation attempt and not a no-op on a protocol already active.
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'suspended' } });
    const refused = await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin)
      .send({ status: 'active' }).expect(400);
    expect(refused.body.message).toContain('5023');
    const row = await prisma.protocol.findUniqueOrThrow({ where: { id: 'gt06' } });
    expect(row.operationalStatus).toBe('suspended');
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'active' } });
  });

  it('needs an explicit confirmation to suspend a protocol that has devices, then records who did it', async () => {
    await prisma.device.create({ data: { imei: DEVICE_IMEI, route: 'gateway', protocol: 'gt06' } });
    const warned = await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin)
      .send({ status: 'suspended', reason: 'maintenance' }).expect(400);
    expect(warned.body.message).toContain('1 registered device');

    const done = await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin)
      .send({ status: 'suspended', reason: 'maintenance', confirm: true }).expect(200);
    expect(done.body.operationalStatus).toBe('suspended');
    expect(done.body.statusReason).toBe('maintenance');
    expect(done.body.devices).toBe(1);

    const audit = await prisma.protocolStatusAudit.findMany({ where: { protocolId: 'gt06' }, orderBy: { createdAt: 'desc' } });
    expect(audit[0]).toMatchObject({ fromStatus: 'active', toStatus: 'suspended', reason: 'maintenance', actorEmail: ADMIN });
  });

  it('a release sync never puts an operator decision back', async () => {
    // The sync that runs on every deploy has just written the technical projection (beforeAll). The
    // suspension taken before it must be exactly as it was.
    const row = await prisma.protocol.findUniqueOrThrow({ where: { id: 'gt06' } });
    expect(row.operationalStatus).toBe('suspended');
    expect(row.statusReason).toBe('operator decision before the release');
    // And the technical fields are still the manifest's, which is what the sync does own.
    expect(row.listenerPort).toBe(5023);
    expect(row.decoder).toBe('traccar');
    // Put it back so the switch tests below start from active.
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'active', statusReason: null } });
  });

  it('records no audit row when nothing changed', async () => {
    const before = await prisma.protocolStatusAudit.count({ where: { protocolId: 'gt06' } });
    await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin)
      .send({ status: 'suspended', reason: 'again', confirm: true }).expect(200);
    expect(await prisma.protocolStatusAudit.count({ where: { protocolId: 'gt06' } })).toBe(before);
  });

  it('hands back the history of the changes', async () => {
    const history = (await request(app.getHttpServer()).get('/protocol-activation/gt06/history').set(admin).expect(200)).body;
    expect(history.length).toBeGreaterThanOrEqual(1);
    expect(history[0].toStatus).toBe('suspended');
  });
});

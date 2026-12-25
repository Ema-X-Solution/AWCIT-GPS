import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { hashPassword } from '@awcit/core';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { ListenerProbe } from '../src/devices/listener-probe';
import { sessionToken } from './session-token';

process.env.JWT_SECRET = 'test-secret-test-secret';
// This deployment says where to reach Teltonika only: activating a protocol it does not name has to be
// refused, and this is how that is measured.
process.env.DEVICE_PROBE_HOSTS = 'teltonika=ingest';
process.env.DEVICE_PUBLISHED_PORTS = '5027';
const run = process.env.DATABASE_URL ? describe : describe.skip;
const repoRoot = path.resolve(__dirname, '../../..');

/**
 * Switching a protocol on and off.
 *
 * Two things this file exists to hold: an activation cannot succeed when the deployment could not
 * receive the devices it would enable, and a release (the catalog sync that runs on every deploy) can
 * never overwrite the decision an operator made.
 *
 * Every test states its own starting point. The file used to carry one long setup in `beforeAll` and
 * then depend on the order the tests ran in: one test left a suspension reason behind, the next one
 * asserted the reason it had written, and the no-op test only meant anything while the protocol was
 * already suspended. Each test now resets the two protocols and their audit trail before it runs, so
 * it passes alone and it passes in the suite.
 */
run('protocol activation', () => {
  const prisma: PrismaClient = createTestPrisma();
  let app: INestApplication;
  let admin: { Authorization: string };
  let viewer: { Authorization: string };
  const ADMIN = 'protocol-admin@awcit.test';
  const VIEWER = 'protocol-viewer@awcit.test';
  const DEVICE_IMEI = '869300000000950';
  const PROTOCOLS = ['gt06', 'teltonika'];

  /** Both protocols active with no reason and no history: the state a test starts from. */
  const resetProtocols = async (): Promise<void> => {
    await prisma.protocolStatusAudit.deleteMany({ where: { protocolId: { in: PROTOCOLS } } });
    for (const id of PROTOCOLS) {
      await prisma.protocol.update({
        where: { id },
        data: { operationalStatus: 'active', statusReason: null, statusChangedAt: null, statusChangedBy: null },
      });
    }
  };

  /** The protocol rows themselves: the release's projection, which every test needs to exist. */
  const provisionProtocols = (): void => {
    execFileSync(
      process.execPath,
      [path.join(repoRoot, 'scripts/db/sync-protocols.mjs'), '--db', process.env.DATABASE_URL!, '--apply'],
      { cwd: repoRoot, encoding: 'utf8' },
    );
  };

  beforeAll(async () => {
    // Provisioning, not a decision: the rows the dashboard switches must exist before anything runs.
    provisionProtocols();
    await prisma.user.deleteMany({ where: { email: { in: [ADMIN, VIEWER] } } });
    await prisma.user.create({ data: { email: ADMIN, passwordHash: await hashPassword('pw-123456'), role: 'admin' } });
    await prisma.user.create({ data: { email: VIEWER, passwordHash: await hashPassword('pw-123456'), role: 'viewer' } });

    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      // The listener probe is the one thing these suites cannot provide: it measures a real port, and
      // the port a protocol is published on is not open in a test. It is stubbed here and tested on
      // its own, against a real socket, in listener-probe.test.ts.
      .overrideProvider(ListenerProbe)
      .useValue({ probe: async () => true })
      .compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();

    const login = async (email: string) => {
      const res = await request(app.getHttpServer()).post('/auth/login').send({ email, password: 'pw-123456' }).expect(201);
      return { Authorization: `Bearer ${sessionToken(res)}` };
    };
    admin = await login(ADMIN);
    viewer = await login(VIEWER);
  });

  /**
   * Refuses to delete anything unless the connection really is a disposable test database.
   *
   * The suites share a database and clean rows between tests, so the one mistake that cannot be taken
   * back is a cleanup running against the application's own database. `scripts/check-test-db.cjs`
   * already refuses to start a suite on anything else; this is the second lock, on the delete itself.
   */
  const assertDisposable = (): void => {
    const url = process.env.DATABASE_URL ?? '';
    const pathname = url ? new URL(url).pathname : '';
    if (!/_test$/.test(pathname) || /[?&]/.test(url)) {
      throw new Error(`refusing to delete rows: ${pathname || '(no database)'} is not a disposable test database`);
    }
  };

  /** Device rows this suite created, so cleanup names them instead of sweeping a whole protocol. */
  const createdDevices: string[] = [];

  beforeEach(async () => {
    assertDisposable();
    // Only this suite's own rows: another file's devices are its fixtures, not ours to delete.
    if (createdDevices.length > 0) {
      await prisma.device.deleteMany({ where: { id: { in: createdDevices.splice(0) } } });
    }
    await prisma.device.deleteMany({ where: { imei: { in: [DEVICE_IMEI] } } });
    await resetProtocols();
  });

  afterAll(async () => {
    await prisma.device.deleteMany({ where: { id: { in: createdDevices } } });
    await prisma.device.deleteMany({ where: { imei: DEVICE_IMEI } });
    await resetProtocols();
    await prisma.user.deleteMany({ where: { email: { in: [ADMIN, VIEWER] } } });
    await prisma.$disconnect();
    await app?.close();
  });

  const list = async () =>
    (await request(app.getHttpServer()).get('/protocol-activation').set(admin).expect(200)).body as Array<Record<string, unknown>>;

  it('shows each protocol with its technical facts, its operational status and whether it is reachable', async () => {
    const rows = await list();
    const ids = rows.map((r) => r.id).sort();
    // A catalogued protocol is listed too: the screen shows what exists, and says why it cannot be
    // switched on (its port is not published by this deployment). The eight of the batch are here
    // from the moment their manifests exist, all catalogued and none of them reachable.
    expect(ids).toEqual([
      'enfora', 'gl100', 'gl200', 'gps103', 'gt06', 'meiligao', 't55', 'teltonika', 'tk103', 'totem', 'xexun',
    ]);
    for (const id of ['enfora', 'gl100', 'gps103', 'meiligao', 't55', 'tk103', 'totem', 'xexun']) {
      const row = rows.find((r) => r.id === id) as { lifecycle: string; receivable: boolean; canActivate: boolean };
      expect({ id, lifecycle: row.lifecycle, receivable: row.receivable, canActivate: row.canActivate })
        .toEqual({ id, lifecycle: 'catalogued', receivable: false, canActivate: false });
    }
    const gl200 = rows.find((r) => r.id === 'gl200') as {
      readiness: { published: boolean };
      canActivate: boolean;
      receivable: boolean;
    };
    expect(gl200.readiness.published).toBe(false);
    expect(gl200.canActivate).toBe(false);
    expect(gl200.receivable).toBe(false);
    const teltonika = rows.find((r) => r.id === 'teltonika')!;
    // Teltonika is Traccar's since 2026-12-22: the port is the same one the client's devices use, and
    // the probe host this suite configures (`teltonika=traccar`) is what makes it reachable.
    expect(teltonika).toMatchObject({
      decoder: 'traccar', route: 'gateway', listenerPort: 5027, operationalStatus: 'active', receivable: true,
    });
    // This deployment does not say where to reach gt06, so it cannot be switched on: the screen must
    // say that rather than offering a switch that would report success and leave the port closed.
    const gt06 = rows.find((r) => r.id === 'gt06')!;
    expect(gt06.receivable).toBe(false);
    expect(String(gt06.notReceivableReason)).toContain('DEVICE_PROBE_HOSTS');
  });

  it('refuses a viewer', async () => {
    await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(viewer).send({ status: 'suspended' }).expect(403);
  });

  it('refuses to activate a protocol this deployment cannot receive, and says why', async () => {
    // Its own starting point: suspended, so this is an activation attempt and not a no-op.
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'suspended' } });
    const refused = await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin)
      .send({ status: 'active' }).expect(400);
    expect(refused.body.message).toContain('does not say where to reach this protocol');
    const row = await prisma.protocol.findUniqueOrThrow({ where: { id: 'gt06' } });
    expect(row.operationalStatus).toBe('suspended');
  });

  it('needs an explicit confirmation to suspend a protocol that has devices, then records who did it', async () => {
    const fixture = await prisma.device.create({ data: { imei: DEVICE_IMEI, route: 'gateway', protocol: 'gt06' } });
    createdDevices.push(fixture.id);
    // Checked before the assertion, so a wrong count names the rows that caused it instead of only
    // reporting the number.
    const gt06Devices = await prisma.device.findMany({ where: { protocol: 'gt06' }, select: { imei: true } });
    expect(gt06Devices.map((d) => d.imei)).toEqual([DEVICE_IMEI]);
    const warned = await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin)
      .send({ status: 'suspended', reason: 'maintenance' }).expect(400);
    expect(warned.body.message).toContain('1 registered device');

    const done = await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin)
      .send({ status: 'suspended', reason: 'maintenance', confirm: true }).expect(200);
    expect(done.body.operationalStatus).toBe('suspended');
    expect(done.body.statusReason).toBe('maintenance');
    expect(done.body.devices).toBe(1);

    const audit = await prisma.protocolStatusAudit.findMany({ where: { protocolId: 'gt06' }, orderBy: { createdAt: 'desc' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ fromStatus: 'active', toStatus: 'suspended', reason: 'maintenance', actorEmail: ADMIN });
  });

  it('a release sync never puts an operator decision back', async () => {
    // The operator's decision is taken first, then the release runs: the sync owns the technical
    // projection and must leave the operational columns exactly as it found them.
    const REASON = 'operator decision before the release';
    await prisma.protocol.update({
      where: { id: 'gt06' },
      data: { operationalStatus: 'suspended', statusReason: REASON },
    });
    provisionProtocols();
    const row = await prisma.protocol.findUniqueOrThrow({ where: { id: 'gt06' } });
    expect(row.operationalStatus).toBe('suspended');
    expect(row.statusReason).toBe(REASON);
    // And the technical fields are still the manifest's, which is what the sync does own.
    expect(row.listenerPort).toBe(5023);
    expect(row.decoder).toBe('traccar');
    // A protocol the sync writes for the first time is not switched on by it either.
    const teltonika = await prisma.protocol.findUniqueOrThrow({ where: { id: 'teltonika' } });
    expect(teltonika.operationalStatus).toBe('active');
  });

  it('records no audit row when nothing changed', async () => {
    // Reach the target state first, so the second request really is a no-op.
    await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin)
      .send({ status: 'suspended', reason: 'first', confirm: true }).expect(200);
    const before = await prisma.protocolStatusAudit.count({ where: { protocolId: 'gt06' } });
    expect(before).toBe(1);
    await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin)
      .send({ status: 'suspended', reason: 'again', confirm: true }).expect(200);
    expect(await prisma.protocolStatusAudit.count({ where: { protocolId: 'gt06' } })).toBe(before);
  });

  it('hands back the history of the changes', async () => {
    await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin)
      .send({ status: 'suspended', reason: 'history', confirm: true }).expect(200);
    const history = (await request(app.getHttpServer()).get('/protocol-activation/gt06/history').set(admin).expect(200)).body;
    expect(history.length).toBeGreaterThanOrEqual(1);
    expect(history[0].toStatus).toBe('suspended');
  });
});

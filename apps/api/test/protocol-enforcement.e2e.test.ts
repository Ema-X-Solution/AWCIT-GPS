import path from 'node:path';
import { execFileSync } from 'node:child_process';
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
process.env.DEVICE_PROBE_HOSTS = 'teltonika=ingest,gt06=traccar';
process.env.DEVICE_PUBLISHED_PORTS = '5027,5023';
const run = process.env.DATABASE_URL ? describe : describe.skip;
const repoRoot = path.resolve(__dirname, '../../..');

/**
 * What the operational switch actually stops.
 *
 * The review of the first draft was blunt and right: `operational_status` was stored and never read,
 * so a "suspended" protocol went on accepting registrations and its models stayed on offer. These
 * tests drive the three places a person reaches a protocol - registering a device, the list the
 * registration dialog asks for, and the catalog that dialog searches - and require all three to say no.
 */
run('protocol operational enforcement', () => {
  const prisma: PrismaClient = createTestPrisma();
  let app: INestApplication;
  let admin: { Authorization: string };
  const ADMIN = 'enforcement-admin@awcit.test';
  const IMEI = '869300000000960';
  const createdDevices: string[] = [];
  /** The listener probe, controllable: these tests are about what the service does with its answer. */
  const probe = { probe: async (_port?: number, _host?: string): Promise<boolean> => true };

  const assertDisposable = (): void => {
    const url = process.env.DATABASE_URL ?? '';
    const pathname = url ? new URL(url).pathname : '';
    if (!/_test$/.test(pathname) || /[?&]/.test(url)) {
      throw new Error(`refusing to delete rows: ${pathname || '(no database)'} is not a disposable test database`);
    }
  };

  beforeAll(async () => {
    execFileSync(
      process.execPath,
      [path.join(repoRoot, 'scripts/db/sync-protocols.mjs'), '--db', process.env.DATABASE_URL!, '--apply'],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    await prisma.user.deleteMany({ where: { email: ADMIN } });
    await prisma.user.create({ data: { email: ADMIN, passwordHash: await hashPassword('pw-123456'), role: 'admin' } });
    const { AppModule } = await import('../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      // The listener probe is the one thing these suites cannot provide: it measures a real port, and
      // the port a protocol is published on is not open in a test. It is stubbed here and tested on
      // its own, against a real socket, in listener-probe.test.ts.
      .overrideProvider(ListenerProbe)
      .useValue(probe)
      .compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();
    const res = await request(app.getHttpServer()).post('/auth/login').send({ email: ADMIN, password: 'pw-123456' }).expect(201);
    admin = { Authorization: `Bearer ${sessionToken(res)}` };
  });

  beforeEach(async () => {
    assertDisposable();
    if (createdDevices.length > 0) await prisma.device.deleteMany({ where: { id: { in: createdDevices.splice(0) } } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'active', statusReason: null } });
  });

  afterAll(async () => {
    await prisma.device.deleteMany({ where: { id: { in: createdDevices } } });
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'active', statusReason: null } });
    await prisma.user.deleteMany({ where: { email: ADMIN } });
    await prisma.$disconnect();
    await app?.close();
  });

  const register = () => request(app.getHttpServer()).post('/devices').set(admin).send({ imei: IMEI, protocol: 'gt06' });

  it('registers a device of a protocol that is switched on', async () => {
    const made = await register().expect(201);
    createdDevices.push(made.body.id);
    expect(made.body.protocol).toBe('gt06');
  });

  it('refuses to register a device of a suspended protocol, and says which protocol and why', async () => {
    // Suspended the way an operator does it, through the admin route, so the whole path is exercised.
    await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin)
      .send({ status: 'suspended', reason: 'operator switched it off', confirm: true }).expect(200);
    const refused = await register().expect(400);
    expect(String(refused.body.message)).toContain('gt06');
    expect(String(refused.body.message)).toContain('suspended');
    expect(String(refused.body.message)).toContain('operator switched it off');
    expect(await prisma.device.count({ where: { imei: IMEI } })).toBe(0);
  });

  it('stops offering a suspended protocol to the registration dialog', async () => {
    const before = (await request(app.getHttpServer()).get('/protocols').set(admin).expect(200)).body.map((p: { id: string }) => p.id);
    expect(before).toContain('gt06');
    await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin)
      .send({ status: 'suspended', reason: 'off', confirm: true }).expect(200);
    const after = (await request(app.getHttpServer()).get('/protocols').set(admin).expect(200)).body.map((p: { id: string }) => p.id);
    expect(after).not.toContain('gt06');
    expect(after).toContain('teltonika');
  });

  it('marks the models of a suspended protocol unavailable in the catalog', async () => {
    const available = (await request(app.getHttpServer()).get('/device-catalog?protocol=gt06&onlyAvailable=true').set(admin).expect(200)).body;
    expect(available.items.length).toBeGreaterThan(0);
    await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin)
      .send({ status: 'suspended', reason: 'off', confirm: true }).expect(200);
    const page = (await request(app.getHttpServer()).get('/device-catalog?protocol=gt06').set(admin).expect(200)).body;
    expect(page.items.length).toBeGreaterThan(0);
    for (const item of page.items) {
      expect(item.available).toBe(false);
      expect(item.unavailableReason).toBe('suspended');
    }
    const only = (await request(app.getHttpServer()).get('/device-catalog?protocol=gt06&onlyAvailable=true').set(admin).expect(200)).body;
    expect(only.items).toHaveLength(0);
  });

  it('takes effect on the next request after the operator switches it back on', async () => {
    await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin)
      .send({ status: 'suspended', reason: 'off', confirm: true }).expect(200);
    await request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin).send({ status: 'active' }).expect(200);
    const made = await register().expect(201);
    createdDevices.push(made.body.id);
  });

  it('reports the five readiness facts separately instead of one switch', async () => {
    type Row = {
      id: string;
      readiness: {
        configured: boolean;
        published: boolean;
        listenerHealthy: boolean;
        infrastructureReady: boolean;
        operationalStatus: string;
        receivable: boolean;
      };
    };
    const rows = (await request(app.getHttpServer()).get('/protocol-activation').set(admin).expect(200)).body as Row[];
    const gt06 = rows.find((r) => r.id === 'gt06')!;
    expect(gt06.readiness).toEqual({
      // This deployment names the ports it publishes, and 5023 is one of them. The probe is stubbed
      // healthy here and tested against a real socket in listener-probe.test.ts.
      configured: true,
      published: true,
      listenerHealthy: true,
      infrastructureReady: true,
      operationalStatus: 'active',
      receivable: true,
    });
  });

  it('reports one receivable value, in every combination of switch and listener', async () => {
    type Row = { id: string; receivable: boolean; canActivate: boolean; notReceivableReason: string | null;
      readiness: { listenerHealthy: boolean; infrastructureReady: boolean; operationalStatus: string; receivable: boolean } };
    const read = async () => ((await request(app.getHttpServer()).get('/protocol-activation').set(admin).expect(200)).body as Row[])
      .find((r) => r.id === 'gt06')!;

    const setHealthy = (healthy: boolean) => probe.probe = async () => healthy;
    const setSwitch = async (status: 'active' | 'suspended') => {
      await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: status } });
    };

    // active + healthy: receivable, and it can be activated.
    setHealthy(true);
    await setSwitch('active');
    let row = await read();
    expect(row).toMatchObject({ receivable: true, canActivate: true, notReceivableReason: null });
    expect(row.readiness.receivable).toBe(row.receivable);

    // active + unhealthy: the switch is on but nothing answers, so it is not receiving.
    setHealthy(false);
    row = await read();
    expect(row).toMatchObject({ receivable: false, canActivate: false });
    expect(String(row.notReceivableReason)).toContain('nothing answers');
    expect(row.readiness.receivable).toBe(row.receivable);

    // suspended + healthy: the infrastructure is fine, the operator has it off.
    setHealthy(true);
    await setSwitch('suspended');
    row = await read();
    expect(row).toMatchObject({ receivable: false, canActivate: true });
    expect(row.readiness.receivable).toBe(row.receivable);
    // Nothing is wrong with the deployment, so there is no reason to show against the infrastructure.
    expect(row.notReceivableReason).toBeNull();

    // suspended + unhealthy: both, and the infrastructure reason wins because it is the fixable one.
    setHealthy(false);
    row = await read();
    expect(row).toMatchObject({ receivable: false, canActivate: false });
    expect(row.readiness.receivable).toBe(row.receivable);
  });
});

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
 * Two people pressing the switch at the same moment.
 *
 * The first draft read the status, decided, and wrote - three steps, no lock - so two concurrent
 * suspensions both read `active`, both decided the change was needed, and wrote two audit rows that
 * each claimed to come from `active`. The second row was a lie about the state it replaced, and the
 * history an operator reads afterwards was wrong.
 *
 * These tests fire the requests at the same time through the real API, and then check the two things
 * that must hold whatever order they land in: one audit row per real transition, and every row's
 * `fromStatus` equal to the `toStatus` of the row before it.
 */
run('protocol switch under concurrency', () => {
  const prisma: PrismaClient = createTestPrisma();
  // A second, independent client: its own connections, so a lock is held by a different session.
  const other: PrismaClient = createTestPrisma();
  let app: INestApplication;
  let admin: { Authorization: string };
  const ADMIN = 'concurrency-admin@awcit.test';
  const IMEI = '869300000000970';
  const createdDevices: string[] = [];

  const patch = (status: 'active' | 'suspended', reason: string) =>
    request(app.getHttpServer()).patch('/protocol-activation/gt06').set(admin).send({ status, reason, confirm: true });

  const audit = () => prisma.protocolStatusAudit.findMany({ where: { protocolId: 'gt06' }, orderBy: { createdAt: 'asc' } });
  const status = async () => (await prisma.protocol.findUniqueOrThrow({ where: { id: 'gt06' } })).operationalStatus;

  const reset = async (): Promise<void> => {
    await prisma.protocolStatusAudit.deleteMany({ where: { protocolId: 'gt06' } });
    await prisma.protocol.update({
      where: { id: 'gt06' },
      data: { operationalStatus: 'active', statusReason: null, statusChangedAt: null, statusChangedBy: null },
    });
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
      .overrideProvider(ListenerProbe)
      .useValue({ probe: async () => true })
      .compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useWebSocketAdapter(new WsAdapter(app));
    await app.init();
    const res = await request(app.getHttpServer()).post('/auth/login').send({ email: ADMIN, password: 'pw-123456' }).expect(201);
    admin = { Authorization: `Bearer ${sessionToken(res)}` };
  });

  beforeEach(async () => {
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await reset();
  });

  afterAll(async () => {
    await prisma.device.deleteMany({ where: { id: { in: createdDevices } } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await reset();
    await prisma.user.deleteMany({ where: { email: ADMIN } });
    await prisma.$disconnect();
    await other.$disconnect();
    await app?.close();
  });

  /** Every audit row's fromStatus is the previous row's toStatus: no row invents a state. */
  const expectConsistentHistory = async (from: 'active' | 'suspended' = 'active'): Promise<void> => {
    const rows = await audit();
    let previous: string = from;
    for (const row of rows) {
      expect(row.fromStatus).toBe(previous);
      previous = row.toStatus;
    }
    expect(previous).toBe(await status());
  };

  it('two suspensions at once write one row, not two', async () => {
    const [a, b] = await Promise.all([patch('suspended', 'first'), patch('suspended', 'second')]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const rows = await audit();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ fromStatus: 'active', toStatus: 'suspended' });
    await expectConsistentHistory();
  });

  it('two activations at once write one row, not two', async () => {
    await patch('suspended', 'off').expect(200);
    await prisma.protocolStatusAudit.deleteMany({ where: { protocolId: 'gt06' } });
    const [a, b] = await Promise.all([patch('active', 'on'), patch('active', 'on again')]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await audit()).toHaveLength(1);
    // The state before these two requests was `suspended`, and both rows must say so.
    await expectConsistentHistory('suspended');
  });

  it('an activation and a suspension at once leave a history that adds up', async () => {
    await patch('suspended', 'off').expect(200);
    const [on, off] = await Promise.all([patch('active', 'on'), patch('suspended', 'off again')]);
    expect([on.status, off.status]).toEqual([200, 200]);
    await expectConsistentHistory();
    // One transition is enough: the pair cannot produce two rows that both start from `suspended`.
    const rows = await audit();
    expect(rows.length).toBeLessThanOrEqual(2);
  });

  it('a registration and a suspension at once agree on how many devices were registered', async () => {
    // Both start together. Whatever order the locks land in, the two answers must agree: either the
    // device was registered before the suspension took its count, or it was refused and the count
    // never included it.
    const [registration, suspension] = await Promise.all([
      request(app.getHttpServer()).post('/devices').set(admin).send({ imei: IMEI, protocol: 'gt06' }),
      patch('suspended', 'mid-registration'),
    ]);
    expect(suspension.status).toBe(200);
    const devices = await prisma.device.findMany({ where: { imei: IMEI }, select: { id: true } });
    createdDevices.push(...devices.map((d) => d.id));

    if (registration.status === 201) {
      // Registered: the suspension that followed is about a protocol that really had one device.
      expect(devices).toHaveLength(1);
      expect(await status()).toBe('suspended');
      const rows = await audit();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ fromStatus: 'active', toStatus: 'suspended' });
    } else {
      // Refused: nothing was created, so nothing was counted either.
      expect(registration.status).toBe(400);
      expect(devices).toHaveLength(0);
    }
    await expectConsistentHistory();
  });

  it('holds the row lock against a second database session', async () => {
    // Two sessions, no API in between: the second one must wait for the first to commit, which is
    // what makes the decision safe with more than one API instance running.
    await reset();
    let releaseFirst: () => void = () => undefined;
    const firstHolds = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = other.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT operational_status FROM protocols WHERE id = 'gt06' FOR UPDATE`;
      await firstHolds;
      await tx.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'suspended' } });
    });
    // Give the first transaction time to take the lock, then start the second.
    await new Promise((r) => setTimeout(r, 150));
    const started = Date.now();
    const second = prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ operational_status: string }>>`
        SELECT operational_status FROM protocols WHERE id = 'gt06' FOR UPDATE`;
      return rows[0].operational_status;
    });
    await new Promise((r) => setTimeout(r, 200));
    releaseFirst();
    await first;
    const seen = await second;
    // The second session did not read the old value: it waited, then saw the committed one.
    expect(seen).toBe('suspended');
    expect(Date.now() - started).toBeGreaterThanOrEqual(200);
  });
});

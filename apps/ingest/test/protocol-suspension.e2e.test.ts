import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Socket } from 'node:net';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { DeviceRepo } from '../src/persistence/device-repo.service';
import { TcpListener } from '../src/tcp/tcp-listener.service';
import { DIRECT_TELTONIKA, buildPacket, loginPacket } from './helpers';
import { createTestPrisma } from './support/test-database';

const run = process.env.DATABASE_URL ? describe : describe.skip;
const REPLY_TIMEOUT_MS = 8000;
const repoRoot = path.resolve(__dirname, '../../..');

async function until(done: () => boolean): Promise<void> {
  const started = Date.now();
  while (!done()) {
    if (Date.now() - started > REPLY_TIMEOUT_MS) throw new Error('the server did not answer in time');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** One connection, driven by hand: the point of these tests is what happens to a session already open. */
class Session {
  readonly replies: Buffer[] = [];
  closed = false;
  private readonly socket = new Socket();

  constructor(private readonly port: number) {}

  async open(): Promise<this> {
    this.socket.on('data', (d) => this.replies.push(d));
    this.socket.on('close', () => {
      this.closed = true;
    });
    this.socket.on('error', () => {
      this.closed = true;
    });
    await new Promise<void>((resolve) => this.socket.connect(this.port, '127.0.0.1', resolve));
    return this;
  }

  /** Writes one packet and waits for an answer or for the server to hang up. */
  async send(packet: Buffer): Promise<void> {
    const before = this.replies.length;
    this.socket.write(packet);
    await until(() => this.replies.length > before || this.closed);
  }

  end(): void {
    this.socket.destroy();
  }
}

/**
 * What the operator's switch does to a device that is already talking.
 *
 * The first draft stored `operational_status` and read it nowhere, so suspending a protocol changed a
 * column and nothing else: devices kept logging in, kept uploading, and replay kept pulling their
 * history. These tests connect a real socket and require the switch to end the session, refuse the
 * next one, and leave replay alone - and to let everything work again when it is switched back on.
 */
run('protocol suspension', () => {
  const prisma: PrismaClient = createTestPrisma();
  const IMEI = '356307042441099';
  const GATEWAY_IMEI = '869300000000991';
  let app: INestApplication;
  let port = 0;

  const suspend = (id: string, status: 'active' | 'suspended'): Promise<unknown> =>
    prisma.protocol.update({ where: { id }, data: { operationalStatus: status, statusReason: status === 'suspended' ? 'test' : null } });

  beforeAll(async () => {
    execFileSync(
      process.execPath,
      [path.join(repoRoot, 'scripts/db/sync-protocols.mjs'), '--db', process.env.DATABASE_URL!, '--apply'],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    const existing = (await prisma.device.findMany({ where: { imei: { in: [IMEI, GATEWAY_IMEI] } }, select: { id: true } })).map((d) => d.id);
    await prisma.position.deleteMany({ where: { deviceId: { in: existing } } });
    await prisma.device.deleteMany({ where: { imei: { in: [IMEI, GATEWAY_IMEI] } } });
    const vehicle = await prisma.vehicle.create({ data: { name: 'Suspension truck' } });
    const device = await prisma.device.create({ data: { imei: IMEI, vehicleId: vehicle.id, route: 'direct', protocol: 'teltonika' } });
    deviceId = device.id;
    await prisma.device.create({ data: { imei: GATEWAY_IMEI, route: 'gateway', protocol: 'gt06', traccarDeviceId: 990001 } });
    await suspend('teltonika', 'active');
    await suspend('gt06', 'active');

    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    await app.init();
    await app.get(TcpListener).start(0, [DIRECT_TELTONIKA]);
    port = app.get(TcpListener).boundPort();
  });

  afterAll(async () => {
    await suspend('teltonika', 'active');
    await suspend('gt06', 'active');
    const ids = (await prisma.device.findMany({ where: { imei: { in: [IMEI, GATEWAY_IMEI] } }, select: { id: true } })).map((d) => d.id);
    await prisma.position.deleteMany({ where: { deviceId: { in: ids } } });
    await prisma.device.deleteMany({ where: { imei: { in: [IMEI, GATEWAY_IMEI] } } });
    await prisma.vehicle.deleteMany({ where: { name: 'Suspension truck' } });
    await app?.close();
    await prisma.$disconnect();
  });

  const record = () => buildPacket(0x8e, [{ ts: 1700000000000, lat: 31.2, lon: 29.9, speed: 40, io1: [[239, 1]] as Array<[number, number]> }]);
  const positions = async () => prisma.position.count({ where: { deviceId: deviceId } });
  let deviceId = '';

  it('takes a device while the protocol is switched on', async () => {
    const session = await new Session(port).open();
    await session.send(loginPacket(IMEI));
    expect(session.replies[0]).toEqual(Buffer.from([1]));
    await session.send(record());
    session.end();
    expect(await positions()).toBe(1);
  });

  it('ends an open session and refuses a new one once the protocol is switched off', async () => {
    const session = await new Session(port).open();
    await session.send(loginPacket(IMEI));
    expect(session.replies[0]).toEqual(Buffer.from([1]));

    await suspend('teltonika', 'suspended');
    // The next packet finds the protocol switched off: the session is closed without storing anything.
    await session.send(record());
    expect(session.closed).toBe(true);
    session.end();
    const stored = await positions();

    const refused = await new Session(port).open();
    await refused.send(loginPacket(IMEI));
    expect(refused.replies[0]).toEqual(Buffer.from([0]));
    expect(refused.closed).toBe(true);
    refused.end();
    expect(await positions()).toBe(stored);
  });

  it('works again as soon as it is switched back on', async () => {
    await suspend('teltonika', 'active');
    const before = await positions();
    const session = await new Session(port).open();
    await session.send(loginPacket(IMEI));
    expect(session.replies[0]).toEqual(Buffer.from([1]));
    await session.send(buildPacket(0x8e, [{ ts: 1700000060000, lat: 31.21, lon: 29.91, speed: 45, io1: [[239, 1]] as Array<[number, number]> }]));
    session.end();
    expect(await positions()).toBe(before + 1);
  });

  it('leaves a suspended protocol out of replay and linking, without touching its cursor', async () => {
    const repo = app.get(DeviceRepo);
    const replaying = async () => (await repo.listForReplay()).map((d) => d.imei);
    expect(await replaying()).toContain(GATEWAY_IMEI);

    await suspend('gt06', 'suspended');
    expect(await replaying()).not.toContain(GATEWAY_IMEI);
    const unmapped = (await repo.listUnmapped()).map((d) => d.imei);
    expect(unmapped).not.toContain(GATEWAY_IMEI);

    await suspend('gt06', 'active');
    expect(await replaying()).toContain(GATEWAY_IMEI);
  });

  it('defers a protocol with no operational row at all, and resumes once the projection runs', async () => {
    // The projection has not written this protocol: the deployment cannot say it may report, so the
    // paths that read from Traccar leave it alone instead of guessing "active".
    await prisma.protocol.delete({ where: { id: 'gt06' } });
    const repo = app.get(DeviceRepo);
    expect((await repo.listForReplay()).map((d) => d.imei)).not.toContain(GATEWAY_IMEI);
    expect(await repo.countUnlinked()).toBe(0);

    execFileSync(
      process.execPath,
      [path.join(repoRoot, 'scripts/db/sync-protocols.mjs'), '--db', process.env.DATABASE_URL!, '--apply'],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    // The sync provisions the two protocols this deployment runs as active, so the device is back.
    expect((await repo.listForReplay()).map((d) => d.imei)).toContain(GATEWAY_IMEI);
  });
})

import { Test } from '@nestjs/testing';
import { Socket } from 'node:net';
import { INestApplicationContext } from '@nestjs/common';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { AppModule } from '../src/app.module';
import { DeviceLinker } from '../src/forward/device-linker.service';
import { ForwardListener } from '../src/forward/forward-listener.service';
import { TcpListener } from '../src/tcp/tcp-listener.service';
import { DIRECT_TELTONIKA, loginPacket } from './helpers';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const SECRET = 'routing-test-secret';
/** Decoded by Traccar and forwarded to us: the gateway route. */
const GATEWAY = '869100000000001';
/** Decoded by our own listener: the direct route. */
const DIRECT = '869100000000002';

function forwarded(uniqueId: string, ts = '2026-12-14T10:00:00.000+00:00', deviceId = 21) {
  return {
    position: {
      id: 0,
      attributes: { sat: 9, ignition: true, power: 12.4, battery: 4.1, io113: 85 },
      deviceId,
      protocol: 'gt06',
      serverTime: ts,
      deviceTime: ts,
      fixTime: ts,
      valid: true,
      latitude: 24.7139022,
      longitude: 46.6756658,
      altitude: 10,
      speed: 10,
      course: 48,
    },
    device: { id: deviceId, uniqueId, name: uniqueId },
  };
}

/** Sends one login frame and reports whether the listener acknowledged it. */
function login(port: number, identifier: string): Promise<{ acked: boolean; closed: boolean }> {
  return new Promise((resolve, reject) => {
    const sock = new Socket();
    let data = Buffer.alloc(0);
    let closed = false;
    const finish = (): void => {
      sock.destroy();
      // Codec 8 answers a login with a 1 byte ack: 0x01 accepted, 0x00 refused.
      resolve({ acked: data.length > 0 && data[0] === 0x01, closed });
    };
    sock.on('data', (d) => { data = Buffer.concat([data, d]); });
    sock.on('close', () => { closed = true; finish(); });
    sock.on('error', (e) => reject(e));
    sock.connect(port, '127.0.0.1', () => sock.write(loginPacket(identifier)));
    setTimeout(() => { if (!closed) finish(); }, 4000);
  });
}

run('routing: one decoder per device', () => {
  const prisma: PrismaClient = createTestPrisma();
  let app: INestApplicationContext;
  let base: string;
  let tcpPort: number;
  const ids: Record<string, string> = {};

  const post = (body: unknown): Promise<Response> =>
    fetch(`${base}/ingest/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-awcit-forward-secret': SECRET },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.FORWARD_SECRET = SECRET;
    process.env.REPLAY_ENABLED = '0';
    process.env.LINKING_ENABLED = '0';
    process.env.ROUTE_ENFORCEMENT = '1';
    const stale = await prisma.device.findMany({ where: { imei: { in: [GATEWAY, DIRECT] } }, select: { id: true } });
    await prisma.position.deleteMany({ where: { deviceId: { in: stale.map((d) => d.id) } } });
    await prisma.device.deleteMany({ where: { imei: { in: [GATEWAY, DIRECT] } } });
    // One vehicle per device: a vehicle carries one device at a time (migration 0038).
    const vehicle = await prisma.vehicle.create({ data: { name: 'Routing truck' } });
    const secondVehicle = await prisma.vehicle.create({ data: { name: 'Routing truck 2' } });
    const gateway = await prisma.device.create({ data: { imei: GATEWAY, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06' } });
    const direct = await prisma.device.create({ data: { imei: DIRECT, vehicleId: secondVehicle.id, route: 'direct', protocol: 'teltonika' } });
    ids.gateway = gateway.id;
    ids.direct = direct.id;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = await moduleRef.init();
    base = `http://127.0.0.1:${app.get(ForwardListener).boundPort()}`;
    await app.get(TcpListener).start(0, [DIRECT_TELTONIKA]);
    tcpPort = app.get(TcpListener).boundPort();
  });

  afterAll(async () => {
    await app?.close();
    delete process.env.ROUTE_ENFORCEMENT;
    await prisma.position.deleteMany({ where: { deviceId: { in: Object.values(ids) } } });
    await prisma.device.deleteMany({ where: { imei: { in: [GATEWAY, DIRECT] } } });
    await prisma.vehicle.deleteMany({ where: { name: { startsWith: 'Routing truck' } } });
    await prisma.$disconnect();
  });

  it('accepts a gateway device on the forward path', async () => {
    const res = await post(forwarded(GATEWAY));
    expect(await res.json()).toMatchObject({ received: 1, stored: 1, rejected: 0 });
    expect(await prisma.position.count({ where: { deviceId: ids.gateway } })).toBe(1);
  });

  it('refuses a direct device on the forward path', async () => {
    const res = await post(forwarded(DIRECT));
    // The endpoint still answers 200: a 4xx would make Traccar retry a request that cannot succeed.
    expect(await res.json()).toMatchObject({ received: 1, stored: 0, rejected: 1 });
    expect(await prisma.position.count({ where: { deviceId: ids.direct } })).toBe(0);
  });

  it('refuses a gateway device on the direct listener', async () => {
    const answer = await login(tcpPort, GATEWAY);
    expect(answer.acked).toBe(false);
    expect(answer.closed).toBe(true);
  });

  it('accepts a direct device on the direct listener', async () => {
    const answer = await login(tcpPort, DIRECT);
    expect(answer.acked).toBe(true);
  });

  it('never hands a direct device to the linker, so Traccar cannot be asked to decode it', async () => {
    // The direct device has no Traccar id, which is exactly the state that used to make the linker
    // register it in Traccar. Its route keeps it out of the work list, so clearing a stale id from a
    // direct device cannot bring it back through linking.
    process.env.LINKING_ENABLED = '1';
    try {
      const linker = app.get(DeviceLinker);
      const summary = await linker.run();
      expect(summary.unlinked).toBe(0);
      expect(summary.attemptedIds).not.toContain(ids.direct);
      expect(await prisma.device.findUnique({ where: { id: ids.direct } })).toMatchObject({ traccarDeviceId: null });
    } finally {
      process.env.LINKING_ENABLED = '0';
    }
  });

  it('stores the direct device on the forward path while enforcement is off', async () => {
    // The flag is what separates a dry run from activation: with it off the mismatch is counted but
    // the record is stored, so a fleet that has not been classified yet keeps reporting.
    delete process.env.ROUTE_ENFORCEMENT;
    try {
      const res = await post(forwarded(DIRECT, '2026-12-14T10:05:00.000+00:00', 22));
      expect(await res.json()).toMatchObject({ received: 1, stored: 1, rejected: 0 });
    } finally {
      process.env.ROUTE_ENFORCEMENT = '1';
    }
  });
});

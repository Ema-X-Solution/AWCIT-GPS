import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { createPrisma, PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { ForwardListener } from '../src/forward/forward-listener.service';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const SECRET = 'test-forward-secret';
const IMEI = '860000000000911';
const OTHER_IMEI = '860000000000912';

/**
 * The Traccar binding is not something a forwarded packet may move.
 *
 * A record carries the Traccar device id it was decoded under, and keeping it next to the identifier
 * is what lets the replay job ask Traccar for this device later. But Traccar's ids are not ours: a
 * reinstall hands out fresh ones, and an id that changes for a device we already bound is a change
 * nobody has reconciled. These tests pin the four ways that can show up, and the rule in all of them:
 * refuse the records, keep the binding, write nothing.
 */
function forwarded(overrides: { imei?: string; traccarId?: number; ts?: string } = {}) {
  const ts = overrides.ts ?? '2026-12-14T11:00:00.000+00:00';
  const imei = overrides.imei ?? IMEI;
  const id = overrides.traccarId ?? 7;
  return {
    position: {
      id: 0,
      attributes: { sat: 9, ignition: true },
      deviceId: id,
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
    device: { id, uniqueId: imei, name: imei },
  };
}

run('a forwarded record cannot move the Traccar binding', () => {
  const prisma: PrismaClient = createPrisma();
  let app: INestApplicationContext;
  let base: string;
  let deviceId: string;
  let otherId: string;

  const post = async (body: unknown) => {
    const res = await fetch(`${base}/ingest/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-awcit-forward-secret': SECRET },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };

  const positions = (id: string) => prisma.position.count({ where: { deviceId: id } });
  const receipts = (id: string) => prisma.traccarReceipt.count({ where: { deviceId: id } });

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.FORWARD_SECRET = SECRET;
    process.env.REPLAY_ENABLED = '0';
    process.env.ROUTE_ENFORCEMENT = '0';
    for (const imei of [IMEI, OTHER_IMEI]) {
      const existing = await prisma.device.findUnique({ where: { imei } });
      if (existing) {
        await prisma.position.deleteMany({ where: { deviceId: existing.id } });
        await prisma.traccarReceipt.deleteMany({ where: { deviceId: existing.id } });
        await prisma.deviceIdentifier.deleteMany({ where: { deviceId: existing.id } });
        await prisma.device.delete({ where: { id: existing.id } });
      }
    }
    const vehicle = await prisma.vehicle.create({ data: { name: 'Binding truck' } });
    const device = await prisma.device.create({
      data: { imei: IMEI, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06', traccarDeviceId: 7, traccarUniqueId: IMEI },
    });
    deviceId = device.id;
    const other = await prisma.device.create({
      data: { imei: OTHER_IMEI, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06', traccarDeviceId: 8, traccarUniqueId: OTHER_IMEI },
    });
    otherId = other.id;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = await moduleRef.init();
    base = `http://127.0.0.1:${app.get(ForwardListener).boundPort()}`;
  });

  afterAll(async () => {
    await app?.close();
    for (const id of [deviceId, otherId]) {
      if (!id) continue;
      await prisma.position.deleteMany({ where: { deviceId: id } });
      await prisma.traccarReceipt.deleteMany({ where: { deviceId: id } });
      await prisma.deviceIdentifier.deleteMany({ where: { deviceId: id } });
    }
    await prisma.device.deleteMany({ where: { imei: { in: [IMEI, OTHER_IMEI] } } });
    await prisma.vehicle.deleteMany({ where: { name: 'Binding truck' } });
    await prisma.$disconnect();
  });

  it('refuses a different Traccar id for a bound device, even when that id is free', async () => {
    const res = await post(forwarded({ traccarId: 4242, ts: '2026-12-14T11:00:00.000+00:00' }));
    expect(res.status).toBe(200);
    // The HTTP body reports counts; the reason for each refusal is in the ingest outcome and its log.
    expect(res.body).toMatchObject({ received: 1, stored: 0, rejected: 1 });

    const device = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(device.traccarDeviceId).toBe(7);
    expect(await positions(deviceId)).toBe(0);
    expect(await receipts(deviceId)).toBe(0);
  });

  it('refuses a batch whose records name different Traccar ids', async () => {
    const res = await post([
      forwarded({ traccarId: 7, ts: '2026-12-14T11:01:00.000+00:00' }),
      forwarded({ traccarId: 99, ts: '2026-12-14T11:01:30.000+00:00' }),
    ]);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ received: 2, stored: 0, rejected: 2 });
    expect(await positions(deviceId)).toBe(0);
    const device = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(device.traccarDeviceId).toBe(7);
  });

  it('keeps one binding when two different ids arrive at the same time', async () => {
    const [a, b] = await Promise.all([
      post(forwarded({ traccarId: 7, ts: '2026-12-14T11:02:00.000+00:00' })),
      post(forwarded({ traccarId: 1234, ts: '2026-12-14T11:02:01.000+00:00' })),
    ]);
    // The one that names the stored binding is stored; the other is refused, whichever landed first.
    const refused = [a, b].filter((r) => r.body.stored === 0);
    const stored = [a, b].filter((r) => r.body.stored === 1);
    expect(stored).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect(refused[0].body.rejected).toBe(1);

    const device = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(device.traccarDeviceId).toBe(7);
    expect(await positions(deviceId)).toBe(1);
  });

  it('refuses a Traccar id another device already holds, and writes no receipt', async () => {
    const res = await post(forwarded({ imei: OTHER_IMEI, traccarId: 7, ts: '2026-12-14T11:03:00.000+00:00' }));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ received: 1, stored: 0, rejected: 1 });

    const other = await prisma.device.findUniqueOrThrow({ where: { id: otherId } });
    expect(other.traccarDeviceId).toBe(8);
    expect(await positions(otherId)).toBe(0);
    expect(await receipts(otherId)).toBe(0);
  });
});

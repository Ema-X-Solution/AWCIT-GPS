import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { normalizeDeviceIdentifier } from '@awcit/core';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { AppModule } from '../src/app.module';
import { ForwardListener } from '../src/forward/forward-listener.service';
import { DeviceRepo } from '../src/persistence/device-repo.service';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const SECRET = 'identifier-test-secret';
/** A gateway tracker registered under a serial, not an IMEI. */
const SERIAL = 'SN-000123';
/** Two devices whose identifiers differ only by leading zeros. Both exist, and they are two devices. */
const PADDED = '000123';
const BARE = '123';
/** A device paired with one Traccar identifier that then reports under another. */
const PAIRED = '869200000000009';
/**
 * A device registered under digits only. A serial that strips to the same digits and is not registered
 * must never resolve to it.
 */
const NUMERIC = '000777';

function forwarded(uniqueId: string, lat = 24.7139022, ts = '2026-12-14T11:00:00.000+00:00', deviceId = 31) {
  return {
    position: {
      id: 0,
      attributes: { sat: 9, ignition: true },
      deviceId,
      protocol: 'gt06',
      serverTime: ts,
      deviceTime: ts,
      fixTime: ts,
      valid: true,
      latitude: lat,
      longitude: 46.6756658,
      altitude: 10,
      speed: 10,
      course: 48,
    },
    device: { id: deviceId, uniqueId, name: uniqueId },
  };
}

run('device identifiers', () => {
  const prisma: PrismaClient = createTestPrisma();
  let app: INestApplicationContext;
  let base: string;
  let repo: DeviceRepo;
  const ids: Record<string, string> = {};
  const all = [SERIAL, PADDED, BARE, PAIRED, NUMERIC];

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
    const stale = await prisma.device.findMany({ where: { imei: { in: all } }, select: { id: true } });
    await prisma.position.deleteMany({ where: { deviceId: { in: stale.map((d) => d.id) } } });
    await prisma.device.deleteMany({ where: { imei: { in: all } } });
    // Created the way the API creates one: the device row and the identifier row it is looked up by.
    // One vehicle per device: a vehicle carries one device at a time (migration 0038).
    let vehicleCount = 0;
    const make = async (imei: string, extra: Record<string, unknown> = {}) => {
      vehicleCount += 1;
      const vehicle = await prisma.vehicle.create({ data: { name: `Identifier truck ${vehicleCount}` } });
      const d = await prisma.device.create({ data: { imei, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06', ...extra } });
      const type = /^[0-9]{15}$/.test(imei) ? 'imei' : 'serial';
      await prisma.deviceIdentifier.create({
        data: { deviceId: d.id, type, value: imei, normalized: normalizeDeviceIdentifier(type, imei), isPrimary: true },
      });
      ids[imei] = d.id;
      return d;
    };
    await make(SERIAL);
    await make(PADDED);
    await make(BARE);
    await make(PAIRED, { traccarUniqueId: '869200000000008' });
    await make(NUMERIC);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = await moduleRef.init();
    base = `http://127.0.0.1:${app.get(ForwardListener).boundPort()}`;
    repo = app.get(DeviceRepo);
  });

  afterAll(async () => {
    await app?.close();
    await prisma.position.deleteMany({ where: { deviceId: { in: Object.values(ids) } } });
    await prisma.device.deleteMany({ where: { imei: { in: all } } });
    await prisma.vehicle.deleteMany({ where: { name: { startsWith: 'Identifier truck' } } });
    await prisma.$disconnect();
  });

  it('finds a device by its identifier row, whatever type it is', async () => {
    const byValue = await repo.findByIdentifier(SERIAL);
    expect(byValue?.id).toBe(ids[SERIAL]);
    // The key is uppercased without whitespace, so a lowercase form finds the same device.
    const byKey = await repo.findByIdentifier('sn-000123');
    expect(byKey?.id).toBe(ids[SERIAL]);
  });

  it('keeps leading zeros: 000123 and 123 are two devices, not one', async () => {
    expect(ids[PADDED]).not.toBe(ids[BARE]);
    expect((await repo.findByIdentifier(PADDED))?.id).toBe(ids[PADDED]);
    expect((await repo.findByIdentifier(BARE))?.id).toBe(ids[BARE]);
  });

  it('does not answer an unregistered serial with the device registered under its digits', async () => {
    // SN-000777 is not registered. Its digits are another device's identifier, and matching them would
    // put a record on a device the record never named.
    expect(await repo.findByIdentifier('SN-000777')).toBeNull();
    expect(await repo.findByIdentifier('sn-000777')).toBeNull();

    const res = await post(forwarded('SN-000777', 24.74, undefined, 44));
    expect(await res.json()).toMatchObject({ received: 1, stored: 0, rejected: 1 });
    // Nothing landed on the numeric device: no position, and no receipt claiming Traccar's row.
    expect(await prisma.position.count({ where: { deviceId: ids[NUMERIC] } })).toBe(0);
    expect(await prisma.traccarReceipt.count({ where: { deviceId: ids[NUMERIC] } })).toBe(0);
    // Its own identifier still resolves it, so the refusal is about the serial, not about the device.
    expect((await repo.findByIdentifier(NUMERIC))?.id).toBe(ids[NUMERIC]);
  });

  it('stores a forwarded position for a serial identifier', async () => {
    const res = await post(forwarded(SERIAL, 24.71, undefined, 41));
    expect(await res.json()).toMatchObject({ received: 1, stored: 1, rejected: 0 });
    expect(await prisma.position.count({ where: { deviceId: ids[SERIAL] } })).toBe(1);
  });

  it('routes a padded identifier to the padded device', async () => {
    const res = await post(forwarded(PADDED, 24.72, undefined, 42));
    expect(await res.json()).toMatchObject({ received: 1, stored: 1, rejected: 0 });
    expect(await prisma.position.count({ where: { deviceId: ids[PADDED] } })).toBe(1);
    expect(await prisma.position.count({ where: { deviceId: ids[BARE] } })).toBe(0);
  });

  it('refuses a record whose identifier contradicts the pairing', async () => {
    const res = await post(forwarded(PAIRED, 24.73, undefined, 43));
    expect(await res.json()).toMatchObject({ received: 1, stored: 0, rejected: 1 });
    expect(await prisma.position.count({ where: { deviceId: ids[PAIRED] } })).toBe(0);
    // The pairing it contradicts is left as it is: the row is evidence, not something to overwrite.
    const row = await prisma.device.findUnique({ where: { id: ids[PAIRED] } });
    expect(row?.traccarUniqueId).toBe('869200000000008');
  });
});

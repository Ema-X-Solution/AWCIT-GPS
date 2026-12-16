import { createPrisma, PrismaClient } from '@awcit/db';
import { positionFingerprint } from '@awcit/core';
import { PositionWriter } from '../src/persistence/position-writer.service';
import { PrismaService } from '../src/persistence/prisma.service';
import { KnownDevice } from '../src/persistence/device-repo.service';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '860000000000888';
const TS = new Date('2026-12-15T12:00:00.250Z');

/**
 * The receipt is the authorisation Traccar's retention uses to delete its own copy of a position. If a
 * receipt could exist without the row, or be written before the row, that authorisation would be a lie
 * and the only copy would go. These tests hold the writer to that, through the real writer and a real
 * database.
 */
run('a receipt is proof, so it only exists with the row it proves', () => {
  const prisma: PrismaClient = createPrisma();
  const service = new PrismaService();
  const writer = new PositionWriter(service);
  let device: KnownDevice;

  const record = (over: Partial<{ ts: Date; lat: number; lon: number; traccarId: bigint }> = {}) => {
    const ts = over.ts ?? TS;
    const lat = over.lat ?? 24.75;
    const lon = over.lon ?? 46.65;
    const attributes = { ignition: true };
    return {
      timestamp: ts,
      latitude: lat,
      longitude: lon,
      speedKmh: 42,
      heading: 90,
      altitude: 10,
      satellites: 9,
      gpsValid: true,
      attributes,
      deviceTime: ts,
      fingerprint: positionFingerprint({ imei: IMEI, deviceTime: ts, fixTime: ts, latitude: lat, longitude: lon, speedKmh: 42, attributes }),
      traccarPositionId: over.traccarId ?? BigInt(900001),
      serverTime: new Date(),
    };
  };

  const receipts = () => prisma.traccarReceipt.count({ where: { deviceId: device.id } });
  const positions = () => prisma.position.count({ where: { deviceId: device.id } });

  beforeAll(async () => {
    await service.$connect();
    const existing = await prisma.device.findUnique({ where: { imei: IMEI } });
    if (existing) {
      await prisma.position.deleteMany({ where: { deviceId: existing.id } });
      await prisma.traccarReceipt.deleteMany({ where: { deviceId: existing.id } });
    }
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Receipt truck' } });
    const vehicle = await prisma.vehicle.create({ data: { name: 'Receipt truck', plate: 'RC 001' } });
    const row = await prisma.device.create({ data: { imei: IMEI, vehicleId: vehicle.id, route: 'gateway' } });
    device = { id: row.id, imei: IMEI, vehicleId: vehicle.id, enabled: true, route: 'gateway', protocol: 'gt06' };
  });

  beforeEach(async () => {
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    await prisma.traccarReceipt.deleteMany({ where: { deviceId: device.id } });
  });

  afterAll(async () => {
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    await prisma.traccarReceipt.deleteMany({ where: { deviceId: device.id } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Receipt truck' } });
    await service.$disconnect();
    await prisma.$disconnect();
  });

  it('writes one row and one receipt for a new position', async () => {
    expect((await writer.save(device, [record()])).inserted).toBe(1);
    expect(await positions()).toBe(1);
    expect(await receipts()).toBe(1);
  });

  it('leaves no receipt behind when the row itself cannot be written', async () => {
    // A constraint the writer cannot satisfy stands in for any insert failure: whatever the cause, the
    // receipt must not survive it.
    await prisma.$executeRawUnsafe(`ALTER TABLE positions ADD CONSTRAINT receipt_test_guard CHECK (lat <> 999)`);
    try {
      await expect(writer.save(device, [record({ lat: 999 })])).rejects.toBeTruthy();
      expect(await positions()).toBe(0);
      expect(await receipts()).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe(`ALTER TABLE positions DROP CONSTRAINT IF EXISTS receipt_test_guard`);
    }
    // The same record goes through once the obstacle is gone: the failure left nothing behind to trip on.
    expect((await writer.save(device, [record({ lat: 999 })])).inserted).toBe(1);
    expect(await receipts()).toBe(1);
  });

  it('receipts a resend that is proven a duplicate', async () => {
    expect((await writer.save(device, [record()])).inserted).toBe(1);
    await prisma.traccarReceipt.deleteMany({ where: { deviceId: device.id } });
    // The row is already there; the resend stores nothing and still proves we hold it.
    expect((await writer.save(device, [record()])).inserted).toBe(0);
    expect(await positions()).toBe(1);
    expect(await receipts()).toBe(1);
  });

  it('survives two writers racing on the same record', async () => {
    const [a, b] = await Promise.all([writer.save(device, [record()]), writer.save(device, [record()])]);
    expect(a.inserted + b.inserted).toBe(1);
    // The receipt count comes from each insert's own result, so the race adds up to one proof, not two.
    expect(a.receipts + b.receipts).toBe(1);
    expect(await positions()).toBe(1);
    expect(await receipts()).toBe(1);
    // And a third writer on the same record proves nothing new: the receipt is already there.
    const again = await writer.save(device, [record()]);
    expect(again.inserted).toBe(0);
    expect(again.receipts).toBe(0);
    expect(await receipts()).toBe(1);
  });
});

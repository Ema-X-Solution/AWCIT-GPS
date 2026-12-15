import { createPrisma, PrismaClient } from '@awcit/db';
import { positionFingerprint, unverifiedFingerprint } from '@awcit/core';
import { PositionWriter } from '../src/persistence/position-writer.service';
import { PrismaService } from '../src/persistence/prisma.service';
import { KnownDevice } from '../src/persistence/device-repo.service';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '860000000000777';
const TS = new Date('2026-12-15T11:00:00.250Z');

/**
 * These go through the real PositionWriter, not a direct Prisma insert: the writer is the code that
 * runs in production, and a test that writes straight to the table proves nothing about it.
 */
run('positions written through PositionWriter', () => {
  const prisma: PrismaClient = createPrisma();
  const service = new PrismaService();
  const writer = new PositionWriter(service);
  let device: KnownDevice;

  beforeAll(async () => {
    await service.$connect();
    const existing = await prisma.device.findUnique({ where: { imei: IMEI } });
    if (existing) await prisma.position.deleteMany({ where: { deviceId: existing.id } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Identity truck' } });
    const vehicle = await prisma.vehicle.create({ data: { name: 'Identity truck', plate: 'ID 001' } });
    const row = await prisma.device.create({ data: { imei: IMEI, vehicleId: vehicle.id } });
    device = { id: row.id, imei: IMEI, vehicleId: vehicle.id, enabled: true };
  });

  afterAll(async () => {
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Identity truck' } });
    await service.$disconnect();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
  });

  /** One record as the device socket produces it. No fingerprint: the writer computes it. */
  const record = (overrides: { ts?: Date; lat?: number; lon?: number; speedKmh?: number; attributes?: Record<string, number | boolean> } = {}) => ({
    timestamp: overrides.ts ?? TS,
    latitude: overrides.lat ?? 24.7139022,
    longitude: overrides.lon ?? 46.6756658,
    speedKmh: overrides.speedKmh ?? 60,
    heading: 48,
    altitude: 10,
    satellites: 9,
    gpsValid: true,
    attributes: overrides.attributes ?? { ignition: true, externalVoltageMv: 12400 },
  });

  it('writes a record and gives it a fingerprint', async () => {
    expect(await writer.save(device, [record()])).toBe(1);
    const rows = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].fingerprint).toHaveLength(64);
  });

  it('recognises a six-decimal resend and keeps an adjacent fix in the same millisecond', async () => {
    // Frozen digest produced by the previous writer.
    const fingerprint = '26f1812c89d1e1cabe4cc55360c0cfbefe1530b463067ac5d95ff9d1882ee9b2';
    expect(await writer.save(device, [{ ...record(), fingerprint }])).toBe(1);
    expect(await writer.save(device, [record()])).toBe(0);
    const adjacent = record({ lat: 24.7139023 });
    expect(await writer.save(device, [adjacent])).toBe(1);
    expect(await writer.save(device, [adjacent, record()])).toBe(0);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(2);
  });

  it('stores two different records that share a timestamp, and counts neither as a duplicate', async () => {
    expect(await writer.save(device, [record()])).toBe(1);
    // The case the old key lost: same device, same millisecond, different record.
    expect(await writer.save(device, [record({ lat: 24.72, lon: 46.68 })])).toBe(1);
    const rows = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.fingerprint)).size).toBe(2);
  });

  it('stores the same record once when it arrives twice', async () => {
    expect(await writer.save(device, [record()])).toBe(1);
    expect(await writer.save(device, [record()])).toBe(0);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('tells the two apart inside one batch as well', async () => {
    expect(await writer.save(device, [record(), record(), record({ speedKmh: 61 })])).toBe(2);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(2);
  });

  it('does not duplicate a record that already exists from before the migration', async () => {
    // Rows written before the identity change carry the constant 'legacy' fingerprint. Re-sending
    // that record computes a real hash, and it must not take a second row beside its own history.
    await prisma.position.create({
      data: {
        deviceId: device.id,
        vehicleId: device.vehicleId,
        ts: TS,
        lat: 24.7139022,
        lon: 46.6756658,
        speedKmh: 60,
        heading: 48,
        altitude: 10,
        satellites: 9,
        gpsValid: true,
        attributes: { ignition: true, externalVoltageMv: 12400 },
        fingerprint: 'legacy',
      },
    });
    expect(await writer.save(device, [record()])).toBe(0);
    const rows = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].fingerprint).toBe('legacy');
  });

  it('stores a genuinely different record at the same instant as a legacy row', async () => {
    // The old key could not tell these apart. Skipping on device and time alone would lose this one.
    await prisma.position.create({
      data: {
        deviceId: device.id,
        vehicleId: device.vehicleId,
        ts: TS,
        lat: 24.7139022,
        lon: 46.6756658,
        speedKmh: 60,
        heading: 48,
        altitude: 10,
        satellites: 9,
        gpsValid: true,
        attributes: { ignition: true, externalVoltageMv: 12400 },
        fingerprint: 'legacy',
      },
    });
    expect(await writer.save(device, [record({ lat: 24.72, lon: 46.68 })])).toBe(1);
    const rows = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(rows).toHaveLength(2);
    expect(rows.some((r) => r.fingerprint === 'legacy')).toBe(true);
  });

  it('still writes a record at a different instant next to a legacy row', async () => {
    await prisma.position.create({
      data: {
        deviceId: device.id,
        vehicleId: device.vehicleId,
        ts: TS,
        lat: 24.7139022,
        lon: 46.6756658,
        speedKmh: 60,
        heading: 48,
        altitude: 10,
        satellites: 9,
        gpsValid: true,
        attributes: {},
        fingerprint: 'legacy',
      },
    });
    expect(await writer.save(device, [record({ ts: new Date(TS.getTime() + 1000) })])).toBe(1);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(2);
  });

  /**
   * The unverified namespace, at the level of the writer that has to live with it.
   *
   * An unverified:v1 identity says a historical row's time source is unknown. Three rules follow, and
   * all three are the writer's: it may never produce one, it may only treat one as a duplicate when
   * the arriving record proves the assumption it made, and otherwise it keeps the record.
   */
  const unverifiedRow = async (assumedDeviceTime: Date, recordToHash: ReturnType<typeof record>) => {
    const body = positionFingerprint({
      imei: IMEI,
      deviceTime: assumedDeviceTime,
      fixTime: recordToHash.timestamp,
      latitude: recordToHash.latitude,
      longitude: recordToHash.longitude,
      speedKmh: recordToHash.speedKmh,
      attributes: recordToHash.attributes,
    });
    await prisma.position.create({
      data: {
        deviceId: device.id,
        vehicleId: device.vehicleId,
        ts: recordToHash.timestamp,
        lat: recordToHash.latitude,
        lon: recordToHash.longitude,
        speedKmh: recordToHash.speedKmh,
        heading: recordToHash.heading,
        altitude: recordToHash.altitude,
        satellites: recordToHash.satellites,
        gpsValid: recordToHash.gpsValid,
        attributes: recordToHash.attributes,
        fingerprint: unverifiedFingerprint(body),
        deviceTime: null,
      },
    });
    return body;
  };

  it('refuses an unverified identity handed to it by a write path', async () => {
    const forged = unverifiedFingerprint(positionFingerprint({
      imei: IMEI, deviceTime: TS, fixTime: TS, latitude: 24.7139022, longitude: 46.6756658,
      speedKmh: 60, attributes: { ignition: true, externalVoltageMv: 12400 },
    }));
    await expect(writer.save(device, [{ ...record(), fingerprint: forged }])).rejects.toThrow(/unverified/);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(0);
  });

  it('treats an unverified row as a duplicate only when the record proves its assumption', async () => {
    await unverifiedRow(TS, record());
    expect(await writer.save(device, [record()])).toBe(0);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('keeps the record when its device time differs from the assumption', async () => {
    await unverifiedRow(new Date(TS.getTime() - 5000), record());
    expect(await writer.save(device, [record()])).toBe(1);
    // Two rows at one fix time, and nothing was dropped: the ambiguity is preserved, not resolved.
    expect(await prisma.position.count({ where: { deviceId: device.id, ts: TS } })).toBe(2);
  });

  it('records the device time it hashed, even when it differs from the fix time', async () => {
    const deviceTime = new Date(TS.getTime() - 4000);
    await writer.save(device, [{ ...record(), deviceTime }]);
    const [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(row.deviceTime?.getTime()).toBe(deviceTime.getTime());
    expect(row.ts.getTime()).toBe(TS.getTime());
  });

  it('uses the same fingerprint the forward path computes', async () => {
    await writer.save(device, [record()]);
    const [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
    const expected = positionFingerprint({
      imei: IMEI,
      deviceTime: TS,
      fixTime: TS,
      latitude: 24.7139022,
      longitude: 46.6756658,
      speedKmh: 60,
      attributes: { ignition: true, externalVoltageMv: 12400 },
    });
    expect(row.fingerprint).toBe(expected);
  });
});

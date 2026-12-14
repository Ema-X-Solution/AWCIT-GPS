import { createPrisma, PrismaClient } from '@awcit/db';
import { positionFingerprint } from '@awcit/core';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '860000000000777';
const TS = new Date('2026-12-15T11:00:00.250Z');

/** One record as the device socket produces it. */
function record(overrides: { lat?: number; lon?: number; speedKmh?: number; attributes?: Record<string, number | boolean> } = {}) {
  return {
    ts: TS,
    lat: overrides.lat ?? 24.7139022,
    lon: overrides.lon ?? 46.6756658,
    speedKmh: overrides.speedKmh ?? 60,
    heading: 48,
    altitude: 10,
    satellites: 9,
    gpsValid: true,
    attributes: overrides.attributes ?? { ignition: true, externalVoltageMv: 12400 },
  };
}

run('positions under the identity key', () => {
  const prisma: PrismaClient = createPrisma();
  let deviceId: string;

  beforeAll(async () => {
    await prisma.position.deleteMany({ where: { deviceId: (await prisma.device.findUnique({ where: { imei: IMEI } }))?.id } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Identity truck' } });
    const vehicle = await prisma.vehicle.create({ data: { name: 'Identity truck', plate: 'ID 001' } });
    const device = await prisma.device.create({ data: { imei: IMEI, vehicleId: vehicle.id } });
    deviceId = device.id;
  });

  afterAll(async () => {
    await prisma.position.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Identity truck' } });
    await prisma.$disconnect();
  });

  /** What PositionWriter does: one insert, duplicates skipped. */
  const insert = (rows: ReturnType<typeof record>[]) =>
    prisma.position.createMany({
      skipDuplicates: true,
      data: rows.map((r) => ({
        deviceId,
        vehicleId: null,
        ts: r.ts,
        lat: r.lat,
        lon: r.lon,
        speedKmh: r.speedKmh,
        heading: r.heading,
        altitude: r.altitude,
        satellites: r.satellites,
        gpsValid: r.gpsValid,
        attributes: r.attributes,
        fingerprint: positionFingerprint({
          imei: IMEI,
          deviceTime: r.ts,
          fixTime: r.ts,
          latitude: r.lat,
          longitude: r.lon,
          speedKmh: r.speedKmh,
          attributes: r.attributes,
        }),
      })),
    });

  it('stores two different records that share a timestamp, and treats neither as a duplicate', async () => {
    await prisma.position.deleteMany({ where: { deviceId } });
    const first = await insert([record()]);
    const second = await insert([record({ lat: 24.72, lon: 46.68 })]);
    expect(first.count).toBe(1);
    // This is the case the old key lost: same device, same millisecond, different record.
    expect(second.count).toBe(1);

    const rows = await prisma.position.findMany({ where: { deviceId }, orderBy: { lat: 'asc' } });
    expect(rows).toHaveLength(2);
    expect(rows[0].fingerprint).not.toBe(rows[1].fingerprint);
  });

  it('stores a record once when the same record arrives twice', async () => {
    await prisma.position.deleteMany({ where: { deviceId } });
    expect((await insert([record()])).count).toBe(1);
    expect((await insert([record()])).count).toBe(0);
    expect(await prisma.position.count({ where: { deviceId } })).toBe(1);
  });

  it('tells the two apart inside one batch as well', async () => {
    await prisma.position.deleteMany({ where: { deviceId } });
    const batch = await insert([record(), record(), record({ speedKmh: 61 })]);
    expect(batch.count).toBe(2);
    expect(await prisma.position.count({ where: { deviceId } })).toBe(2);
  });

  it('keeps the old key working for a device that only ever sends one record per timestamp', async () => {
    await prisma.position.deleteMany({ where: { deviceId } });
    const rows = [0, 1, 2].map((i) => ({ ...record(), ts: new Date(TS.getTime() + i * 1000) }));
    expect((await insert(rows)).count).toBe(3);
    const stored = await prisma.position.findMany({ where: { deviceId }, orderBy: { ts: 'asc' } });
    expect(stored.map((r) => r.ts.getTime())).toEqual(rows.map((r) => r.ts.getTime()));
  });
});

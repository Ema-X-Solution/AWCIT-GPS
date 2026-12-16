import { createPrisma, PrismaClient } from '@awcit/db';
import { parseForwardBody, TraccarForwardBody } from '../src/forward/traccar-payload';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '869000000000555';

/**
 * The row that is already in the database, written before the sensor map changed.
 *
 * The fingerprint below is the one the old code produced for this exact position: it hashed the five
 * values both paths agreed on, and the GT06 record in question carried none of them but `ignition`
 * and the signal. Reading `batteryLevel` from now on must not turn that row into two rows when the
 * same Traccar position is replayed, which is the only way to change what a card shows without
 * rewriting history.
 */
const OLD_FINGERPRINT = 'v2:ecc72d19f07d9055fdebc865fc014b211ca4073709dc45cbd88dd93356b15cc2';
const OLD_ATTRIBUTES = { ignition: true, gsmSignal: 19 };

const body: TraccarForwardBody = {
  position: {
    id: 0,
    attributes: { sat: 7, ignition: true, batteryLevel: 78, odometer: 123456, fuelLevel: 41, rssi: 19, driverUniqueId: 'D-77', vin: 'JT1234567890' },
    deviceId: 7,
    protocol: 'gt06',
    serverTime: '2026-12-16T05:00:00.000+00:00',
    deviceTime: '2026-12-16T05:00:00.000+00:00',
    fixTime: '2026-12-16T05:00:00.000+00:00',
    valid: true,
    latitude: 24.7139022,
    longitude: 46.6756658,
    altitude: 10,
    speed: 32.39742,
    course: 48,
  },
  device: { id: 7, uniqueId: IMEI },
};

run('a record stored before the sensor map changed', () => {
  const prisma: PrismaClient = createPrisma();
  let deviceId: string;

  beforeAll(async () => {
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    const vehicle = await prisma.vehicle.create({ data: { name: 'Attribute truck', plate: 'ATT 001' } });
    const device = await prisma.device.create({ data: { imei: IMEI, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06' } });
    deviceId = device.id;

    // The row exactly as the previous code wrote it: old attributes, old fingerprint.
    const record = parseForwardBody(body).records[0];
    await prisma.position.create({
      data: {
        deviceId,
        vehicleId: vehicle.id,
        ts: record.position.timestamp,
        lat: record.position.latitude,
        lon: record.position.longitude,
        speedKmh: record.position.speedKmh,
        heading: record.position.heading,
        altitude: record.position.altitude,
        satellites: record.position.satellites,
        gpsValid: record.position.gpsValid,
        attributes: OLD_ATTRIBUTES,
        fingerprint: OLD_FINGERPRINT,
        deviceTime: record.deviceTime!,
      },
    });
  });

  afterAll(async () => {
    await prisma.position.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Attribute truck' } });
    await prisma.$disconnect();
  });

  it('is the same record after the change: the fingerprint is unchanged', () => {
    expect(parseForwardBody(body).records[0].fingerprint).toBe(OLD_FINGERPRINT);
  });

  it('stays one row, and keeps the values it was written with', async () => {
    const before = await prisma.position.count({ where: { deviceId } });
    expect(before).toBe(1);

    // The same position arriving again, as a replay or a retry would deliver it.
    const { records } = parseForwardBody(body);
    const inserted = await prisma.$executeRaw`
      INSERT INTO positions (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites,
                             gps_valid, attributes, fingerprint, device_time)
      VALUES (${deviceId}::uuid, NULL, ${records[0].position.timestamp}, ${records[0].position.latitude},
              ${records[0].position.longitude}, ${records[0].position.speedKmh}, ${records[0].position.heading},
              ${records[0].position.altitude}, ${records[0].position.satellites}, ${records[0].position.gpsValid},
              ${JSON.stringify(records[0].position.attributes)}::jsonb, ${records[0].fingerprint},
              ${records[0].deviceTime ?? null})
      ON CONFLICT (device_id, ts, fingerprint) DO NOTHING`;
    expect(inserted).toBe(0);
    expect(await prisma.position.count({ where: { deviceId } })).toBe(1);

    // And the stored row was not rewritten behind our back: history keeps what it was written with.
    const row = await prisma.position.findFirstOrThrow({ where: { deviceId } });
    expect(row.attributes).toEqual(OLD_ATTRIBUTES);
  });
});

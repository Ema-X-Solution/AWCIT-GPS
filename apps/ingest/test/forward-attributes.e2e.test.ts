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

  // The re-send is proven through the real forward endpoint in forward.e2e.test.ts: a manual
  // INSERT ... ON CONFLICT DO NOTHING only ever proved the statement, never the writer.

});

import { Test } from '@nestjs/testing';
import { Socket } from 'node:net';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { AppModule } from '../src/app.module';
import { VehicleProcessor } from '../src/processing/vehicle-processor.service';
import { TcpListener } from '../src/tcp/tcp-listener.service';
import { DIRECT_TELTONIKA, buildPacket, loginPacket } from './helpers';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

/** How long one packet may take to be answered before the test gives up. */
const REPLY_TIMEOUT_MS = 8000;

/** Waits until `done()` holds, so nothing here depends on how fast the machine is. */
async function until(done: () => boolean): Promise<void> {
  const started = Date.now();
  while (!done()) {
    if (Date.now() - started > REPLY_TIMEOUT_MS) throw new Error('the server did not answer in time');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/**
 * Sends the packets one after another, waiting for each answer before the next one goes out. The
 * server acks only once the packet is stored and its rules have run, so when talk() resolves the
 * database holds everything the packet caused. A device that is hung up on is a valid end: a
 * rejected login and a records frame with no device are answered with a close, not a reply.
 */
function talk(port: number, sends: Buffer[]): Promise<Buffer[]> {
  return new Promise((resolve, reject) => {
    const replies: Buffer[] = [];
    const sock = new Socket();
    let hungUp = false;
    sock.on('data', (d) => replies.push(d));
    sock.on('end', () => { hungUp = true; });
    sock.on('close', () => { hungUp = true; });
    sock.on('error', (e) => { if (replies.length === 0) reject(e); });
    sock.connect(port, '127.0.0.1', async () => {
      try {
        for (const b of sends) {
          const before = replies.length;
          sock.write(b);
          await until(() => replies.length > before || hungUp);
        }
        sock.end();
        resolve(replies);
      } catch (e) {
        sock.destroy();
        reject(e as Error);
      }
    });
  });
}

run('ingest end to end', () => {
  const prisma = createTestPrisma();
  let port = 0;
  let close: () => Promise<void>;
  let processor: VehicleProcessor;
  const IMEI = '356307042441013';

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    // A zone with no vehicles on it watches every vehicle, so a zone left behind by an earlier run
    // adds its own exit alert to the next one. The test database is cleared completely.
    await prisma.position.deleteMany(); await prisma.device.deleteMany(); await prisma.vehicle.deleteMany();
    await prisma.geofenceVehicle.deleteMany(); await prisma.geofence.deleteMany();
    const v = await prisma.vehicle.create({ data: { name: 'Test truck', plate: 'ABC 123' } });
    await prisma.device.create({ data: { imei: IMEI, vehicleId: v.id } });
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = await mod.init();
    // The shipped manifests decode nothing here (every protocol is Traccar's now), so the suite
    // opens the socket it tests with the direct manifest explicitly.
    await app.get(TcpListener).start(0, [DIRECT_TELTONIKA]);
    port = app.get(TcpListener).boundPort();
    processor = app.get(VehicleProcessor);
    close = () => app.close();
  });
  afterAll(async () => { await close(); await prisma.$disconnect(); });

  const rec = (ts: number, lat: number, speed: number) => ({ ts, lat, lon: 29.9, speed, io1: [[239, 1]] as Array<[number, number]> });

  test('registered device: stores records, acks, updates vehicle, ignores duplicates', async () => {
    const pkt = buildPacket(0x8e, [rec(1700000000000, 31.2, 40), rec(1700000060000, 31.21, 55)]);
    const replies = await talk(port, [loginPacket(IMEI), pkt, pkt]);
    expect(replies[0]).toEqual(Buffer.from([1]));
    expect(Buffer.concat(replies.slice(1))).toEqual(Buffer.from([0, 0, 0, 2, 0, 0, 0, 2]));
    expect(await prisma.position.count()).toBe(2); // resend did not duplicate
    const v = await prisma.vehicle.findFirstOrThrow();
    expect(v.lastLat).toBeCloseTo(31.21, 5);
    expect(v.lastSpeedKmh).toBe(55);
    expect(v.ignition).toBe(true);
  });

  test('old buffered records do not overwrite newer vehicle state', async () => {
    await talk(port, [loginPacket(IMEI), buildPacket(0x08, [rec(1600000000000, 30.0, 10)])]);
    expect((await prisma.vehicle.findFirstOrThrow()).lastLat).toBeCloseTo(31.21, 5);
    expect(await prisma.position.count()).toBe(3); // stored in history anyway (default partition)
  });

  test('a device switched off in the dashboard stops feeding the fleet, even on an open session', async () => {
    const before = await prisma.position.count();
    // The session logs in while the device is on, then the dashboard switches it off.
    const replies = await new Promise<Buffer[]>((resolve, reject) => {
      const sock = new Socket();
      const got: Buffer[] = [];
      let sentRecords = false;
      sock.on('data', async (d) => {
        got.push(d);
        if (got.length === 1 && !sentRecords) {
          sentRecords = true;
          await prisma.device.updateMany({ where: { imei: IMEI }, data: { enabled: false } });
          sock.write(buildPacket(0x08, [rec(Date.now() - 5000, 31.4, 30)]));
        }
      });
      sock.on('close', () => resolve(got));
      sock.on('error', reject);
      sock.connect(port, '127.0.0.1', () => sock.write(loginPacket(IMEI)));
    });
    expect(replies[0]).toEqual(Buffer.from([1]));
    expect(await prisma.position.count()).toBe(before); // the record never landed
    // A fresh login is refused as well.
    const refused = await talk(port, [loginPacket(IMEI)]);
    expect(refused[0]).toEqual(Buffer.from([0]));
    await prisma.device.updateMany({ where: { imei: IMEI }, data: { enabled: true } });
  });

  test('a record dated in the future is stored nowhere and cannot move the marker', async () => {
    const v = await prisma.vehicle.findFirstOrThrow();
    const lat = v.lastLat;
    const before = await prisma.position.count();
    await talk(port, [loginPacket(IMEI), buildPacket(0x08, [rec(Date.now() + 6 * 60_000, 40.0, 20)])]);
    expect(await prisma.position.count()).toBe(before);
    expect((await prisma.vehicle.findFirstOrThrow()).lastLat).toBeCloseTo(lat ?? 0, 5);
  });

  test('unregistered IMEI gets 0x00 and nothing is stored', async () => {
    const before = await prisma.position.count();
    const replies = await talk(port, [loginPacket('111111111111111'), buildPacket(0x08, [rec(1700000120000, 31.3, 20)])]);
    expect(replies[0]).toEqual(Buffer.from([0]));
    expect(await prisma.position.count()).toBe(before);
  });

  test('rules: live drive raises one overspeed alert, starts a trip and raises a geofence exit', async () => {
    const v = await prisma.vehicle.findFirstOrThrow();
    await prisma.vehicle.update({ where: { id: v.id }, data: { speedLimitKmh: 60 } });
    const fence = await prisma.geofence.create({ data: { name: 'Depot', centerLat: 31.5, centerLon: 29.9, radiusM: 300 } });
    await prisma.geofenceVehicle.create({ data: { geofenceId: fence.id, vehicleId: v.id } });
    processor.clearCache();
    const now = Date.now();
    // 13 records, 10 s apart, 80 km/h (limit 60). Starts at the depot, then drives north out of it.
    const records = Array.from({ length: 13 }, (_, i) => ({
      ts: now - (130 - i * 10) * 1000, lat: 31.5 + i * 0.0015, lon: 29.9, speed: 80, io1: [[239, 1]] as Array<[number, number]>,
    }));
    await talk(port, [loginPacket(IMEI), buildPacket(0x08, records)]);
    const alerts = await prisma.alert.findMany({ where: { vehicleId: v.id }, orderBy: { occurredAt: 'asc' } });
    expect(alerts.filter((a) => a.type === 'overspeed')).toHaveLength(1);
    // Checked by the zone this test created, not by type alone: a leftover zone would otherwise
    // show up as a second exit and hide the real regression.
    expect(alerts.filter((a) => a.type === 'geofence_exit' && a.geofenceId === fence.id)).toHaveLength(1);
    const trips = await prisma.trip.findMany({ where: { vehicleId: v.id } });
    expect(trips).toHaveLength(1);
    expect(trips[0].endedAt).toBeNull();
    expect(trips[0].distanceM).toBeGreaterThan(1000);
  });
});

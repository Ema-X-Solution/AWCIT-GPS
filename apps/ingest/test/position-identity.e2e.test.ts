import { createPrisma, Prisma, PrismaClient } from '@awcit/db';
import type { AttributeValue } from '@awcit/core';
import { positionFingerprint, positionFingerprintV2, previousPositionFingerprint, unverifiedFingerprint } from '@awcit/core';
import { PositionWriter } from '../src/persistence/position-writer.service';
import { PrismaService } from '../src/persistence/prisma.service';
import { KnownDevice } from '../src/persistence/device-repo.service';
import { TeltonikaSession } from '../src/adapters/teltonika/teltonika.session';
import { toForwardRecord } from '../src/forward/traccar-payload';
import { FrameHandler } from '../src/processing/frame-handler.service';
import { DeviceRepo } from '../src/persistence/device-repo.service';
import { RawPackets } from '../src/persistence/raw-packet.service';
import { buildPacket, loginPacket } from './helpers';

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
    device = { id: row.id, imei: IMEI, vehicleId: vehicle.id, enabled: true, route: 'direct', protocol: 'teltonika' };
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
    expect((await writer.save(device, [record()])).inserted).toBe(1);
    const rows = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(rows).toHaveLength(1);
    // v2 and its version prefix: 64 hex characters plus "v2:".
    expect(rows[0].fingerprint).toHaveLength(67);
    expect(rows[0].fingerprint.startsWith('v2:')).toBe(true);
  });

  it('recognises a six-decimal resend and keeps an adjacent fix in the same millisecond', async () => {
    // Frozen digest produced by the previous writer.
    const fingerprint = '26f1812c89d1e1cabe4cc55360c0cfbefe1530b463067ac5d95ff9d1882ee9b2';
    expect((await writer.save(device, [{ ...record(), fingerprint }])).inserted).toBe(1);
    expect((await writer.save(device, [record()])).inserted).toBe(0);
    const adjacent = record({ lat: 24.7139023 });
    expect((await writer.save(device, [adjacent])).inserted).toBe(1);
    expect((await writer.save(device, [adjacent, record()])).inserted).toBe(0);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(2);
  });

  it('stores two different records that share a timestamp, and counts neither as a duplicate', async () => {
    expect((await writer.save(device, [record()])).inserted).toBe(1);
    // The case the old key lost: same device, same millisecond, different record.
    expect((await writer.save(device, [record({ lat: 24.72, lon: 46.68 })])).inserted).toBe(1);
    const rows = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.fingerprint)).size).toBe(2);
  });

  it('stores the same record once when it arrives twice', async () => {
    expect((await writer.save(device, [record()])).inserted).toBe(1);
    expect((await writer.save(device, [record()])).inserted).toBe(0);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('tells the two apart inside one batch as well', async () => {
    expect((await writer.save(device, [record(), record(), record({ speedKmh: 61 })])).inserted).toBe(2);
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
    expect((await writer.save(device, [record()])).inserted).toBe(0);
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
    expect((await writer.save(device, [record({ lat: 24.72, lon: 46.68 })])).inserted).toBe(1);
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
    expect((await writer.save(device, [record({ ts: new Date(TS.getTime() + 1000) })])).inserted).toBe(1);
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
    expect((await writer.save(device, [record()])).inserted).toBe(0);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('keeps the record when its device time differs from the assumption', async () => {
    await unverifiedRow(new Date(TS.getTime() - 5000), record());
    expect((await writer.save(device, [record()])).inserted).toBe(1);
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
    // Both paths compute the identity in packages/core; the writer only supplies the record.
    const expected = positionFingerprintV2({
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

/**
 * One record, two ingest paths.
 *
 * The device socket and the Traccar forward describe the same record with different attribute names:
 * the socket keeps raw IO ids beside the readable ones, Traccar keeps the readable ones and adds a
 * signal of its own. Both records here come out of the real decoders, so what is compared is what
 * production compares.
 */
const IMEI_FORWARD = '860000000000778';
run('one record delivered by both paths', () => {
  const prisma: PrismaClient = createPrisma();
  const service = new PrismaService();
  const writer = new PositionWriter(service);
  let device: KnownDevice;

  const TS = Date.UTC(2026, 11, 15, 11, 0, 0, 250);
  const LAT = 24.7139022;
  const LON = 46.6756658;

  beforeAll(async () => {
    await service.$connect();
    const existing = await prisma.device.findUnique({ where: { imei: IMEI_FORWARD } });
    if (existing) await prisma.position.deleteMany({ where: { deviceId: existing.id } });
    await prisma.device.deleteMany({ where: { imei: IMEI_FORWARD } });
    await prisma.vehicle.deleteMany({ where: { name: 'Dual path truck' } });
    const vehicle = await prisma.vehicle.create({ data: { name: 'Dual path truck', plate: 'DUAL 01' } });
    const row = await prisma.device.create({ data: { imei: IMEI_FORWARD, vehicleId: vehicle.id, route: 'gateway' } });
    device = { id: row.id, imei: IMEI_FORWARD, vehicleId: vehicle.id, enabled: true, route: 'gateway', protocol: 'gt06' };
  });

  afterAll(async () => {
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    await prisma.device.deleteMany({ where: { imei: IMEI_FORWARD } });
    await prisma.vehicle.deleteMany({ where: { name: 'Dual path truck' } });
    await service.$disconnect();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
  });

  /** The record as the device socket produces it: real Codec 8E bytes, real parser. */
  const socketRecord = (options: { io1?: Array<[number, number]>; io2?: Array<[number, number]>; sats?: number; speed?: number; ignition?: boolean; eventIoId?: number } = {}) => {
    const io1 = options.io1 ?? [[239, options.ignition === false ? 0 : 1], [240, 1], [113, 85]];
    const io2 = options.io2 ?? [[66, 12400], [67, 4100]];
    const packet = buildPacket(0x8e, [{
      ts: TS, lat: LAT, lon: LON, speed: options.speed ?? 90, sats: options.sats ?? 9, io1, io2,
      eventIoId: options.eventIoId ?? 0,
    }]);
    const session = new TeltonikaSession();
    session.push(loginPacket(IMEI_FORWARD));
    const frame = session.push(packet).find((f) => f.kind === 'records');
    if (!frame || frame.kind !== 'records') throw new Error('the packet did not parse');
    return frame.records[0];
  };

  /** The same record as Traccar forwards it: translated names, a signal of its own, no raw IO ids. */
  const forwardRecord = (options: { ignition?: boolean; rssi?: number | null; onlyIgnition?: boolean; sat?: number | null; valid?: boolean; id?: number } = {}) => {
    const attributes: Record<string, unknown> = options.onlyIgnition
      ? { ignition: options.ignition ?? true }
      : {
        ignition: options.ignition ?? true,
        motion: true,
        power: 12.4,
        battery: 4.1,
        io113: 85,
      };
    // A protocol that reports no satellite count sends no `sat` key at all.
    if (options.sat !== null) attributes.sat = options.sat ?? 9;
    if (options.rssi !== null && !options.onlyIgnition) attributes.rssi = options.rssi ?? 4;
    const record = toForwardRecord(
      {
        id: options.id ?? 0,
        deviceId: 3,
        deviceTime: new Date(TS).toISOString(),
        fixTime: new Date(TS).toISOString(),
        // A payload with no validity flag has no `valid` key at all, which is the case the code used
        // to read as `true`. It has to be absent here too, or the test proves nothing.
        ...(options.valid === undefined ? {} : { valid: options.valid }),
        latitude: LAT,
        longitude: LON,
        altitude: 10,
        speed: 90 / 1.852,
        course: 90,
        attributes,
      },
      { id: 3, uniqueId: IMEI_FORWARD },
    );
    if (typeof record === 'string') throw new Error(`the forward payload was rejected: ${record}`);
    // The same mapping the forward ingest service hands the writer.
    return {
      ...record.position,
      fingerprint: record.fingerprint,
      deviceTime: record.deviceTime,
      traccarPositionId: record.traccarPositionId,
      serverTime: record.serverTime ?? null,
    };
  };

  it('stores one row when the socket record arrives first', async () => {
    expect((await writer.save(device, [socketRecord()])).inserted).toBe(1);
    expect((await writer.save(device, [forwardRecord()])).inserted).toBe(0);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('stores one row when the forwarded record arrives first', async () => {
    expect((await writer.save(device, [forwardRecord()])).inserted).toBe(1);
    expect((await writer.save(device, [socketRecord()])).inserted).toBe(0);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('stores one row when the record carries only the ignition IO', async () => {
    // IO 239 on its own: the socket stores io_239 and ignition, Traccar forwards ignition only.
    expect((await writer.save(device, [socketRecord({ io1: [[239, 1]], io2: [] })])).inserted).toBe(1);
    expect((await writer.save(device, [forwardRecord({ onlyIgnition: true })])).inserted).toBe(0);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('stores one row when a signal only Traccar reports differs or is absent', async () => {
    expect((await writer.save(device, [socketRecord()])).inserted).toBe(1);
    expect((await writer.save(device, [forwardRecord({ rssi: 0 })])).inserted).toBe(0);
    expect((await writer.save(device, [forwardRecord({ rssi: null })])).inserted).toBe(0);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('stores one row when a sensor only the socket translates is present', async () => {
    // IO 68 (battery current) and IO 16 (odometer) have no name on the forward path.
    expect((await writer.save(device, [socketRecord({ io1: [[239, 1], [240, 1], [113, 85]], io2: [[66, 12400], [67, 4100], [68, 120], [16, 12345]] })])).inserted).toBe(1);
    expect((await writer.save(device, [forwardRecord()])).inserted).toBe(0);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('keeps two genuinely different records that share one millisecond', async () => {
    // Same instant, same position, same speed: only the ignition state separates them, and it is in
    // the identity, so the second record is stored rather than swallowed.
    expect((await writer.save(device, [socketRecord({ ignition: true })])).inserted).toBe(1);
    expect((await writer.save(device, [forwardRecord({ ignition: false })])).inserted).toBe(1);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(2);
  });

  it('stores one row through retries and replays', async () => {
    expect((await writer.save(device, [forwardRecord()])).inserted).toBe(1);
    expect((await writer.save(device, [forwardRecord()])).inserted).toBe(0);
    expect((await writer.save(device, [forwardRecord()])).inserted).toBe(0);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('stores one row when ten writers race on the same record', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => writer.save(device, [forwardRecord()])),
    );
    expect(results.reduce((a, b) => a + b.inserted, 0)).toBe(1);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('does not duplicate a row written before v2 by the other path', async () => {
    // A socket row from before the change: v1 hashed every attribute, including the raw IO ids.
    const asSocket = socketRecord();
    const v1 = positionFingerprint({
      imei: IMEI_FORWARD,
      deviceTime: asSocket.timestamp,
      fixTime: asSocket.timestamp,
      latitude: asSocket.latitude,
      longitude: asSocket.longitude,
      speedKmh: asSocket.speedKmh,
      attributes: asSocket.attributes,
    });
    await prisma.position.create({
      data: {
        deviceId: device.id,
        vehicleId: device.vehicleId,
        ts: asSocket.timestamp,
        lat: asSocket.latitude,
        lon: asSocket.longitude,
        speedKmh: asSocket.speedKmh,
        heading: asSocket.heading,
        altitude: asSocket.altitude,
        satellites: asSocket.satellites,
        gpsValid: asSocket.gpsValid,
        attributes: asSocket.attributes,
        fingerprint: v1,
        deviceTime: asSocket.timestamp,
      },
    });
    expect((await writer.save(device, [forwardRecord()])).inserted).toBe(0);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('stores an unreported satellite count as unknown, and keeps the fix', async () => {
    // The row can say "the protocol did not tell us" instead of inventing a zero.
    expect((await writer.save(device, [forwardRecord({ sat: null })])).inserted).toBe(1);
    const [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(row.satellites).toBeNull();
    expect(row.gpsValid).toBe(true);
    expect(row.speedKmh).toBeCloseTo(90, 1);
  });

  it('stores a reported count of zero as no fix, with no speed', async () => {
    expect((await writer.save(device, [forwardRecord({ sat: 0 })])).inserted).toBe(1);
    const [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(row.satellites).toBe(0);
    expect(row.gpsValid).toBe(false);
    expect(row.speedKmh).toBe(0);
  });

  it('stores valid = false as no fix even with satellites', async () => {
    expect((await writer.save(device, [forwardRecord({ valid: false })])).inserted).toBe(1);
    const [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(row.satellites).toBe(9);
    expect(row.gpsValid).toBe(false);
    expect(row.speedKmh).toBe(0);
  });

  it('treats two records that differ only in event detail as one record, and keeps both packets', async () => {
    // The identity hashes what both paths can see. eventIoId and the raw io_* keys are socket-only
    // diagnostics, so two records that agree on device, times, position, speed and the five identity
    // values are one record even when their event ids differ. What follows is what actually happens to
    // the second one, and where its event detail is kept.
    const first = socketRecord({ eventIoId: 239 });
    const second = socketRecord({ eventIoId: 240, io2: [[66, 12400], [67, 4100], [68, 120]] });
    expect(second.attributes.eventIoId).toBe(240);
    expect(first.attributes.eventIoId).toBe(239);

    const saved = await writer.save(device, [first, second]);
    expect(saved.inserted).toBe(1);
    const rows = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(rows).toHaveLength(1);
    // The row that is kept is the first one and carries its own event id, not the second's.
    expect((rows[0].attributes as Record<string, unknown>).eventIoId).toBe(239);

    // The second record is not lost: the socket writes the bytes of every packet it accepts to
    // raw_packets before any record reaches the writer.
    const devices = new DeviceRepo(service, { mark: () => undefined } as never);
    const rawPackets = new RawPackets(service);
    await prisma.$executeRawUnsafe('DELETE FROM raw_packets WHERE imei = $1', IMEI_FORWARD);
    const handler = new FrameHandler(
      devices,
      writer,
      { update: async () => null } as never,
      { vehicleUpdated: async () => {} } as never,
      rawPackets,
      { process: async () => {} } as never,
      { isActive: async () => ({ active: true, reason: null }) } as never,
    );
    const known = await devices.findByImei(IMEI_FORWARD);
    if (!known) throw new Error('the device is not registered');
    const session = new TeltonikaSession();
    session.push(loginPacket(IMEI_FORWARD));
    const packetFor = (eventIoId: number) => buildPacket(0x8e, [{
      ts: TS + 1000, lat: LAT, lon: LON, speed: 90, sats: 9,
      io1: [[239, 1], [240, 1], [113, 85]], io2: [[66, 12400], [67, 4100]], eventIoId,
    }]);
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    for (const packet of [packetFor(239), packetFor(240)]) {
      for (const frame of session.push(packet)) {
        if (frame.kind === 'records') await handler.handle(frame, known, IMEI_FORWARD);
      }
    }
    const rawRows = await prisma.$queryRawUnsafe(
      'SELECT hex FROM raw_packets WHERE imei = $1 ORDER BY id', IMEI_FORWARD,
    ) as Array<{ hex: string }>;
    expect(rawRows).toHaveLength(2);
    expect(rawRows[0].hex).not.toBe(rawRows[1].hex);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('keeps a forwarded record with no validity flag, with and without a satellite count', async () => {
    // Absent `valid`, absent `sat`: nothing to trust but the coordinates.
    expect((await writer.save(device, [forwardRecord({ valid: undefined, sat: null })])).inserted).toBe(1);
    let [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(row.gpsValid).toBe(true);
    expect(row.satellites).toBeNull();
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    // Absent `valid`, satellites reported.
    expect((await writer.save(device, [forwardRecord({ valid: undefined, sat: 9 })])).inserted).toBe(1);
    [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(row.gpsValid).toBe(true);
    expect(row.satellites).toBe(9);
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    // Present `valid = false` with satellites: no fix.
    expect((await writer.save(device, [forwardRecord({ valid: false, sat: 9 })])).inserted).toBe(1);
    [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(row.gpsValid).toBe(false);
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    // Present `valid = true` with a count of zero: no fix.
    expect((await writer.save(device, [forwardRecord({ valid: true, sat: 0 })])).inserted).toBe(1);
    [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(row.gpsValid).toBe(false);
  });

  it('keeps a Traccar position receipt for a forwarded record that carries one', async () => {
    // A forwarded record carries Traccar's own position id once Traccar has stored it. The receipt is
    // what authorises Traccar's retention to delete its copy, so it has to exist for every stored
    // record, including one the socket had already written.
    expect((await writer.save(device, [socketRecord()])).inserted).toBe(1);
    expect((await writer.save(device, [forwardRecord({ id: 900001 })])).inserted).toBe(0);
    let receipts = await prisma.traccarReceipt.count({ where: { deviceId: device.id } });
    expect(receipts).toBe(1);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);

    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    await prisma.traccarReceipt.deleteMany({ where: { deviceId: device.id } });
    // The other order: Traccar first, then the same record on the socket.
    expect((await writer.save(device, [forwardRecord({ id: 900002 })])).inserted).toBe(1);
    expect((await writer.save(device, [socketRecord()])).inserted).toBe(0);
    receipts = await prisma.traccarReceipt.count({ where: { deviceId: device.id } });
    expect(receipts).toBe(1);
    // A replay of the same Traccar row writes no second receipt and no second row.
    expect((await writer.save(device, [forwardRecord({ id: 900002 })])).inserted).toBe(0);
    expect(await prisma.traccarReceipt.count({ where: { deviceId: device.id } })).toBe(1);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('keeps one receipt when ten writers race on the same Traccar position', async () => {
    await prisma.traccarReceipt.deleteMany({ where: { deviceId: device.id } });
    const results = await Promise.all(
      Array.from({ length: 10 }, () => writer.save(device, [forwardRecord({ id: 900003 })])),
    );
    expect(results.reduce((a, b) => a + b.inserted, 0)).toBe(1);
    // Ten writers, one receipt: the count comes from each insert's own result, not from what was sent.
    expect(results.reduce((a, b) => a + b.receipts, 0)).toBe(1);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
    expect(await prisma.traccarReceipt.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('keeps the socket-only sensor data when Traccar arrives first', async () => {
    // The forwarded record carries the five identity values and nothing else, so the row it writes has
    // no odometer and no battery current. The socket copy of the same record is a duplicate, and its
    // extra values are filled into the row instead of being thrown away.
    const forwarded = forwardRecord({ id: 900004 });
    expect((await writer.save(device, [forwarded])).inserted).toBe(1);
    const socket = socketRecord({ io1: [[239, 1], [240, 1], [113, 85]], io2: [[66, 12400], [67, 4100], [68, 120], [16, 12345]] });
    expect(socket.attributes.io_68).toBe(120);
    expect((await writer.save(device, [socket])).inserted).toBe(0);
    const [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
    const attributes = row.attributes as Record<string, unknown>;
    expect(attributes.io_68).toBe(120);
    expect(attributes.totalOdometerM).toBe(12345);
    expect(attributes.externalVoltageMv).toBe(12400);
  });

  it('collapses two records that differ only in sensors the identity does not carry', async () => {
    // Odometer, battery current, a digital input and an unknown IO element are not in the identity, so
    // these two are one record as far as the platform can prove. The rule is stated in
    // packages/core/src/position-identity.ts, and the bytes of both packets are kept in raw_packets.
    const a = socketRecord({ io1: [[239, 1], [240, 1], [113, 85], [1, 1]], io2: [[66, 12400], [67, 4100], [68, 120], [16, 1000]] });
    const b = socketRecord({ io1: [[239, 1], [240, 1], [113, 85], [1, 0]], io2: [[66, 12400], [67, 4100], [68, 999], [16, 2000]] });
    expect(a.attributes.io_68).not.toBe(b.attributes.io_68);
    expect((await writer.save(device, [a, b])).inserted).toBe(1);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
    // A record that differs in one of the five identity values is still two rows.
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    const c = socketRecord({ io1: [[239, 1], [240, 1], [113, 85]], io2: [[66, 12400], [67, 4100]] });
    const d = socketRecord({ io1: [[239, 0], [240, 1], [113, 85]], io2: [[66, 12400], [67, 4100]] });
    expect((await writer.save(device, [c, d])).inserted).toBe(2);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(2);
  });

  it('does not let a v1 row swallow a record with a different device time', async () => {
    // The row's hash was built from the row's own device time. A record carrying another one is a
    // different record and must be stored, with its own receipt, or retention would later delete
    // Traccar's copy of a record we do not hold.
    await prisma.traccarReceipt.deleteMany({ where: { deviceId: device.id } });
    const at = (offsetMs: number) => new Date(TS + offsetMs);
    const base = socketRecord();
    const identityOf = (deviceTime: Date) => ({
      imei: IMEI_FORWARD, deviceTime, fixTime: at(0), latitude: base.latitude,
      longitude: base.longitude, speedKmh: base.speedKmh, gpsValid: base.gpsValid, attributes: base.attributes,
    });
    await prisma.position.create({
      data: {
        deviceId: device.id, vehicleId: device.vehicleId, ts: base.timestamp, lat: base.latitude,
        lon: base.longitude, speedKmh: base.speedKmh, heading: base.heading, altitude: base.altitude,
        satellites: base.satellites, gpsValid: base.gpsValid, attributes: base.attributes,
        fingerprint: positionFingerprint(identityOf(at(0))), deviceTime: null,
      },
    });
    // Same device time: a duplicate, and no receipt of its own.
    expect((await writer.save(device, [{ ...base, deviceTime: at(0) }])).inserted).toBe(0);
    // Five seconds later: a different record, stored, with its receipt.
    expect((await writer.save(device, [{ ...base, deviceTime: at(5000), traccarPositionId: 900010n }])).inserted).toBe(1);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(2);
    const receipts = await prisma.traccarReceipt.findMany({ where: { deviceId: device.id } });
    expect(receipts.map((r) => Number(r.traccarPositionId))).toEqual([900010]);
    // A v2 row behaves the same way.
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    await prisma.traccarReceipt.deleteMany({ where: { deviceId: device.id } });
    expect((await writer.save(device, [base])).inserted).toBe(1);
    expect((await writer.save(device, [{ ...base, deviceTime: at(5000) }])).inserted).toBe(1);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(2);
  });

  it('keeps a valid fix that arrives after an invalid one at the same instant', async () => {
    // Same instant, same zero speed, same coordinates: only the fix separates them, and the fix is part
    // of the identity, so neither order loses the valid record and neither invents a duplicate.
    const invalid = socketRecord({ sats: 0 });
    const valid = socketRecord({ sats: 9 });
    expect(invalid.speedKmh).toBe(0);
    expect((await writer.save(device, [invalid])).inserted).toBe(1);
    expect((await writer.save(device, [valid])).inserted).toBe(1);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(2);
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    expect((await writer.save(device, [valid])).inserted).toBe(1);
    expect((await writer.save(device, [invalid])).inserted).toBe(1);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(2);
  });

  it('fills the sensors a duplicate record carries and the stored row lacks', async () => {
    // Forward first: the row has the five values and nothing else. Then the socket record with odometer
    // and battery current arrives as a duplicate: its values are added, the row's own are untouched.
    expect((await writer.save(device, [forwardRecord({ id: 900011 })])).inserted).toBe(1);
    const socket = socketRecord({ io1: [[239, 1], [240, 1], [113, 85]], io2: [[66, 12400], [67, 4100], [68, 120], [16, 12345]] });
    expect((await writer.save(device, [socket])).inserted).toBe(0);
    const [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
    const attributes = row.attributes as Record<string, unknown>;
    expect(attributes.io_68).toBe(120);
    expect(attributes.totalOdometerM).toBe(12345);
    expect(attributes.externalVoltageMv).toBe(12400);
    // The socket-first order reaches the same place.
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    expect((await writer.save(device, [socket])).inserted).toBe(1);
    expect((await writer.save(device, [forwardRecord({ id: 900012 })])).inserted).toBe(0);
    const [again] = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect((again.attributes as Record<string, unknown>).io_68).toBe(120);
  });

  it('merges the sensors of a record whose row another writer has not committed yet', async () => {
    // The window the merge used to leave open: writer A inserts the row and holds its transaction, the
    // writer handling this batch loses the conflict and its merge runs before A commits, so the merge
    // finds nothing and the sensors are gone. The merge is now part of the insert transaction, so it
    // waits on A's lock and fills the row after A commits.
    const forwarded = forwardRecord({ id: 900041 });
    const socket = socketRecord({ io1: [[239, 1], [240, 1], [113, 85]], io2: [[66, 12400], [67, 4100], [68, 120], [16, 12345]] });
    const other = createPrisma();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const holder = other.$transaction(async (tx) => {
      await tx.position.create({
        data: {
          deviceId: device.id, vehicleId: device.vehicleId, ts: forwarded.timestamp,
          lat: forwarded.latitude, lon: forwarded.longitude, speedKmh: forwarded.speedKmh,
          heading: forwarded.heading, altitude: forwarded.altitude, satellites: forwarded.satellites,
          gpsValid: forwarded.gpsValid, attributes: forwarded.attributes as Prisma.InputJsonObject,
          fingerprint: forwarded.fingerprint, deviceTime: forwarded.deviceTime ?? forwarded.timestamp,
        },
      });
      await held;
    });
    try {
      // Let A reach its insert and hold the row lock before this batch starts.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const saving = writer.save(device, [socket]);
      await new Promise((resolve) => setTimeout(resolve, 300));
      release();
      expect((await saving).inserted).toBe(0);
      await holder;
    } finally {
      release();
      await holder.catch(() => undefined);
      await other.$disconnect();
    }
    const [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
    const attributes = row.attributes as Record<string, unknown>;
    expect(attributes.io_68).toBe(120);
    expect(attributes.totalOdometerM).toBe(12345);
    expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
  });

  it('keeps a v1 row recognisable after a duplicate enriches it', async () => {
    // A row written by the previous writer hashed its own attribute map, and enrichment changes that
    // map. The first enrichment keeps the original map under v1Attributes, so the row's hash can still
    // be rebuilt from the row itself; the stored hash is never rewritten.
    // The row keeps the coordinates it was stored with, at full precision. The six-decimal case is the
    // hash the previous writer computed from those same coordinates, not a rounded copy of the row:
    // rounding the row and then hashing it with the seven-decimal function would test nothing.
    const cases: Array<[string, (identity: Parameters<typeof positionFingerprint>[0]) => string]> = [
      ['seven decimals', positionFingerprint],
      ['six decimals', previousPositionFingerprint],
    ];
    for (const [name, hashOf] of cases) {
      await prisma.position.deleteMany({ where: { deviceId: device.id } });
      const base = socketRecord();
      const original = base.attributes as Record<string, AttributeValue>;
      const at = new Date(TS);
      const v1 = hashOf({
        imei: IMEI_FORWARD, deviceTime: at, fixTime: at, latitude: base.latitude,
        longitude: base.longitude, speedKmh: base.speedKmh, attributes: original,
      });
      await prisma.position.create({
        data: {
          deviceId: device.id, vehicleId: device.vehicleId, ts: at, lat: base.latitude, lon: base.longitude,
          speedKmh: base.speedKmh, heading: base.heading, altitude: base.altitude,
          satellites: base.satellites, gpsValid: base.gpsValid, attributes: original,
          fingerprint: v1, deviceTime: null,
        },
      });
      // The same record, replayed with sensors the row does not hold: a duplicate that enriches it.
      const enriched = socketRecord({ io1: [[239, 1], [240, 1], [113, 85]], io2: [[66, 12400], [67, 4100], [68, 120], [16, 12345]] });
      expect([name, (await writer.save(device, [enriched])).inserted]).toEqual([name, 0]);
      let [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
      let attributes = row.attributes as Record<string, unknown>;
      expect(attributes.io_68).toBe(120);
      expect(attributes.v1Attributes).toEqual(original);
      // The stored hash is never rewritten, and the enriched record replayed again is still the row.
      expect(row.fingerprint).toBe(v1);
      expect([name, (await writer.save(device, [enriched])).inserted]).toEqual([name, 0]);
      [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
      attributes = row.attributes as Record<string, unknown>;
      expect(row.fingerprint).toBe(v1);
      expect(attributes.v1Attributes).toEqual(original);
      expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(1);
      // A fix one ten-millionth of a degree away is a different record and is still stored: the
      // seven-decimal comparison is not weakened to make the duplicate check pass.
      const adjacent = socketRecord({ io1: [[239, 1], [240, 1], [113, 85]], io2: [[66, 12400], [67, 4100], [68, 120], [16, 12345]] });
      (adjacent as { latitude: number }).latitude = Number((base.latitude + 1e-7).toFixed(7));
      expect([name, (await writer.save(device, [adjacent])).inserted]).toEqual([name, 1]);
      expect(await prisma.position.count({ where: { deviceId: device.id } })).toBe(2);
    }
  });

  it('does not let an invalid v1 row swallow a valid record at the same instant', async () => {
    // A v1 hash never carried the fix, so the row alone cannot prove it. The row's own gps_valid is
    // compared with the record's, which is the only way an invalid row and a valid record at the same
    // instant stay two records.
    const at = new Date(TS);
    const base = socketRecord({ sats: 0 });
    const v1 = positionFingerprint({
      imei: IMEI_FORWARD, deviceTime: at, fixTime: at, latitude: base.latitude,
      longitude: base.longitude, speedKmh: base.speedKmh, attributes: base.attributes,
    });
    const writeRow = async (gpsValid: boolean, satellites: number) => {
      await prisma.position.deleteMany({ where: { deviceId: device.id } });
      await prisma.position.create({
        data: {
          deviceId: device.id, vehicleId: device.vehicleId, ts: at, lat: base.latitude, lon: base.longitude,
          speedKmh: base.speedKmh, heading: base.heading, altitude: base.altitude, satellites,
          gpsValid, attributes: base.attributes, fingerprint: v1, deviceTime: null,
        },
      });
    };
    // Invalid row, valid record arriving: stored, not swallowed.
    await writeRow(false, 0);
    expect((await writer.save(device, [socketRecord({ sats: 9 })])).inserted).toBe(1);
    // The other direction: a valid row must not swallow an invalid record either.
    await writeRow(true, 9);
    expect((await writer.save(device, [socketRecord({ sats: 0 })])).inserted).toBe(1);
  });

  it('merges complementary sensors of two records in one batch, and of two racing writers', async () => {
    // Same batch: the insert keeps one row, and the other record's sensors are merged before it.
    const a = socketRecord({ io1: [[239, 1], [240, 1], [113, 85]], io2: [[66, 12400], [67, 4100], [68, 120]] });
    const b = socketRecord({ io1: [[239, 1], [240, 1], [113, 85]], io2: [[66, 12400], [67, 4100], [16, 12345]] });
    expect((await writer.save(device, [a, b])).inserted).toBe(1);
    let [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
    let attributes = row.attributes as Record<string, unknown>;
    expect(attributes.io_68).toBe(120);
    expect(attributes.totalOdometerM).toBe(12345);
    // Two writers at once, each holding one of the two records.
    await prisma.position.deleteMany({ where: { deviceId: device.id } });
    await Promise.all([writer.save(device, [a]), writer.save(device, [b])]);
    const rows = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(rows).toHaveLength(1);
    attributes = rows[0].attributes as Record<string, unknown>;
    expect(attributes.io_68).toBe(120);
    expect(attributes.totalOdometerM).toBe(12345);
  });

  it('writes the v2 identity, and one row for one record', async () => {
    expect((await writer.save(device, [socketRecord()])).inserted).toBe(1);
    const [row] = await prisma.position.findMany({ where: { deviceId: device.id } });
    expect(row.fingerprint.startsWith('v2:')).toBe(true);
    expect(row.fingerprint).toHaveLength(67);
  });
});

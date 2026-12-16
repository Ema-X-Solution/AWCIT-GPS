import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { createPrisma, PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { ForwardListener } from '../src/forward/forward-listener.service';
import { parseForwardBody } from '../src/forward/traccar-payload';
import {
  AttributeValue,
  positionFingerprint,
  positionFingerprintV2,
  storedIdentityAttributes,
  unverifiedFingerprint,
} from '@awcit/core';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const SECRET = 'test-forward-secret';
// Parser output captured from base commit b1bacd0 (see the fixture's own note): the row shape and the
// identity a deployment of that commit writes, which is what this branch has to keep recognising.
const baseFixture = require('./fixtures/forward-base-b1bacd0.json');
const IMEI = '860000000000901';

/** One record in the shape Traccar's forwarder posts. */
function forwarded(overrides: { lat?: number; lon?: number; ts?: string; speed?: number; id?: number } = {}) {
  const ts = overrides.ts ?? '2026-12-14T10:00:00.000+00:00';
  return {
    position: {
      id: overrides.id ?? 0,
      attributes: { sat: 9, ignition: true, power: 12.4, battery: 4.1, io113: 85, motion: true },
      deviceId: 7,
      protocol: 'teltonika',
      serverTime: ts,
      deviceTime: ts,
      fixTime: ts,
      valid: true,
      latitude: overrides.lat ?? 24.7139022,
      longitude: overrides.lon ?? 46.6756658,
      altitude: 10,
      speed: overrides.speed ?? 32.39742,
      course: 48,
    },
    device: { id: 7, uniqueId: IMEI, name: IMEI },
  };
}

run('the Traccar forward endpoint', () => {
  const prisma: PrismaClient = createPrisma();
  let app: INestApplicationContext;
  let base: string;
  let deviceId: string;

  const post = (body: unknown, secret = SECRET): Promise<Response> =>
    fetch(`${base}/ingest/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-awcit-forward-secret': secret },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.FORWARD_SECRET = SECRET;
    process.env.REPLAY_ENABLED = '0';
    await prisma.position.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    const vehicle = await prisma.vehicle.create({ data: { name: 'Forward truck', plate: 'FWD 001' } });
    const device = await prisma.device.create({ data: { imei: IMEI, vehicleId: vehicle.id, route: 'gateway' } });
    deviceId = device.id;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = await moduleRef.init();
    const listener = app.get(ForwardListener);
    base = `http://127.0.0.1:${listener.boundPort()}`;
  });

  afterAll(async () => {
    await app?.close();
    await prisma.position.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { name: 'Forward truck' } });
    await prisma.$disconnect();
  });

  it('stores a forwarded position once and recognises the same record when it is sent again', async () => {
    const first = await post(forwarded({ ts: '2026-12-14T10:00:00.000+00:00' }));
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ received: 1, stored: 1, duplicate: 0 });

    // A Traccar retry, or a replay run, sends the identical record: nothing new is written.
    const again = await post(forwarded({ ts: '2026-12-14T10:00:00.000+00:00' }));
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ received: 1, stored: 0, duplicate: 1 });

    const rows = await prisma.position.findMany({ where: { deviceId } });
    expect(rows).toHaveLength(1);
    // v2 identity: "v2:" and 64 hex characters.
    expect(rows[0].fingerprint).toHaveLength(67);
    expect(rows[0].fingerprint.startsWith('v2:')).toBe(true);
    expect(rows[0].lat).toBeCloseTo(24.7139022, 6);
    expect(rows[0].speedKmh).toBeCloseTo(60, 1);
  });

  it('stores a re-sent record once and merges the attributes the second copy adds', async () => {
    // Through the real endpoint and the real PositionWriter, because the question is what the writer
    // does with a record it has already stored: a manual INSERT proves the SQL statement, not this.
    const thin = forwarded({ ts: '2026-12-14T09:00:00.000+00:00', lat: 24.7001 });
    (thin.position as { attributes?: Record<string, unknown> }).attributes = { sat: 8, ignition: true, battery: 4.1, power: 12.4 };
    const first = await post(thin);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ received: 1, stored: 1, duplicate: 0 });

    const before = await prisma.position.findFirstOrThrow({ where: { deviceId, ts: new Date('2026-12-14T09:00:00.000Z') } });
    const receiptsBefore = await prisma.traccarReceipt.count({ where: { deviceId } });

    // The same record again, with two attributes the first copy did not carry. The identity does not
    // use them, so it is the same record: one row, enriched, and no second receipt.
    const richer = forwarded({ ts: '2026-12-14T09:00:00.000+00:00', lat: 24.7001 });
    (richer.position as { attributes?: Record<string, unknown> }).attributes = { sat: 8, ignition: true, battery: 4.1, power: 12.4, rssi: 71, odometer: 15200 };
    const second = await post(richer);
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ received: 1, stored: 0, duplicate: 1 });

    const rows = await prisma.position.findMany({ where: { deviceId, ts: new Date('2026-12-14T09:00:00.000Z') } });
    expect(rows).toHaveLength(1);
    const attrs = rows[0].attributes as Record<string, unknown>;
    // The values it was written with are still there, and the new ones were merged in.
    expect(attrs.gsmSignal).toBe(71);
    expect(attrs.odometerM).toBe(15200);
    expect(attrs.ignition).toBe(true);
    expect(attrs.batteryVoltageMv).toBe(4100); // from the first copy, not overwritten by the second
    expect(rows[0].fingerprint).toBe(before.fingerprint);
    expect(await prisma.traccarReceipt.count({ where: { deviceId } })).toBe(receiptsBefore);
  });

  it('writes exactly one receipt for a re-sent record that carries a Traccar id', async () => {
    // A receipt is only written for a record with a Traccar position id (the writer filters on it), so
    // a test with id 0 proves nothing about duplicates. This one uses a real, positive id: the record
    // is sent twice and the receipts table must hold one row for that id, not two.
    const id = 5001;
    const first = await post(forwarded({ id, ts: '2026-12-14T09:30:00.000+00:00', lat: 24.702 }));
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ received: 1, stored: 1, duplicate: 0 });

    const again = await post(forwarded({ id, ts: '2026-12-14T09:30:00.000+00:00', lat: 24.702 }));
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ received: 1, stored: 0, duplicate: 1 });

    const receipts = await prisma.traccarReceipt.findMany({ where: { deviceId, traccarPositionId: BigInt(id) } });
    expect(receipts).toHaveLength(1);
    expect(Number(receipts[0].traccarPositionId)).toBe(id);
    // And the position itself is one row, not two.
    const rows = await prisma.position.findMany({ where: { deviceId, ts: new Date('2026-12-14T09:30:00.000Z') } });
    expect(rows).toHaveLength(1);
  });

  it('treats a GT06 re-send as the same record as a row written before the identity was recorded', async () => {
    // The historical row: written the old way, its fingerprint built from the identity keys only, and
    // its stored map carrying a battery level that came from Traccar's own `batteryLevel` - a value the
    // identity never hashed. Re-sending that record must not store it a second time.
    const ts = new Date('2026-12-14T09:15:00.000Z');
    const gt06Imei = '860000000000903';
    const vehicle = await prisma.vehicle.create({ data: { name: 'Historical truck', plate: 'HIS 001' } });
    const gt06 = await prisma.device.create({
      data: { imei: gt06Imei, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06' },
    });
    try {
      const body = forwarded({ id: 7001, ts: '2026-12-14T09:15:00.000+00:00', lat: 24.705 });
      (body.position as { attributes?: Record<string, unknown> }).attributes = {
        sat: 8, ignition: true, battery: 4.1, power: 12.4, batteryLevel: 78, rssi: 19,
      };
      body.device = { id: 903, uniqueId: gt06Imei, name: gt06Imei };
      (body.position as { deviceId?: number }).deviceId = 903;
      const parsed = parseForwardBody(body);
      if (typeof parsed === 'string') throw new Error(parsed);
      const record = parsed.records[0];

      // The identity the writer hashes for this record, and the row a previous version would have left.
      const historicalFingerprint = positionFingerprintV2({
        imei: gt06Imei,
        deviceTime: record.deviceTime!,
        fixTime: record.position.timestamp,
        latitude: record.position.latitude,
        longitude: record.position.longitude,
        speedKmh: record.position.speedKmh,
        gpsValid: record.position.gpsValid,
        attributes: { ignition: true, externalVoltageMv: 12400, batteryVoltageMv: 4100 },
      });
      await prisma.$executeRaw`
        INSERT INTO positions (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites,
                               gps_valid, attributes, fingerprint, device_time)
        VALUES (${gt06.id}::uuid, ${vehicle.id}::uuid, ${ts}, 24.705, ${record.position.longitude},
                ${record.position.speedKmh}, 0, 0, 8, true,
                ${JSON.stringify({ ignition: true, externalVoltageMv: 12400, batteryVoltageMv: 4100, batteryLevelPct: 78, gsmSignal: 19 })}::jsonb,
                ${historicalFingerprint}, ${record.deviceTime})`;

      const res = await post(body);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ received: 1, stored: 0, duplicate: 1 });
      const rows = await prisma.position.findMany({ where: { deviceId: gt06.id } });
      expect(rows).toHaveLength(1);
      // The row keeps the identity it was written with: nothing was rewritten.
      expect(rows[0].fingerprint).toBe(historicalFingerprint);
    } finally {
      await prisma.position.deleteMany({ where: { deviceId: gt06.id } });
      await prisma.device.deleteMany({ where: { id: gt06.id } });
      await prisma.vehicle.deleteMany({ where: { id: vehicle.id } });
    }
  });

  it('treats a GT06 re-send as the same record as an unverified row, with the battery from Traccar only', async () => {
    // The case the reserved key exists for: no io113 at all, so the battery level arrives as Traccar's
    // own `batteryLevel`, is stored, and is NOT part of the identity. The unverified row's body must be
    // the hash of that same projection, or the re-send looks like a new record.
    const ts = new Date('2026-12-14T09:20:00.000Z');
    const imei = '860000000000904';
    const vehicle = await prisma.vehicle.create({ data: { name: 'Unverified truck', plate: 'UNV 001' } });
    const device = await prisma.device.create({ data: { imei, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06' } });
    try {
      const body = forwarded({ id: 7002, ts: '2026-12-14T09:20:00.000+00:00', lat: 24.706 });
      (body.position as { attributes?: Record<string, unknown> }).attributes = {
        sat: 9, ignition: true, battery: 4.1, power: 12.4, batteryLevel: 78, rssi: 19,
      };
      body.device = { id: 904, uniqueId: imei, name: imei };
      (body.position as { deviceId?: number }).deviceId = 904;
      const parsed = parseForwardBody(body);
      if (typeof parsed === 'string') throw new Error(parsed);
      const record = parsed.records[0];

      // The identity projection the writer uses: the identity inputs, and batteryLevelPct is not one of
      // them because it came from the standard key rather than io113.
      const identityMap = { ignition: true, externalVoltageMv: 12400, batteryVoltageMv: 4100 };
      const v2 = positionFingerprintV2({
        imei,
        deviceTime: record.deviceTime!,
        fixTime: record.position.timestamp,
        latitude: record.position.latitude,
        longitude: record.position.longitude,
        speedKmh: record.position.speedKmh,
        gpsValid: record.position.gpsValid,
        attributes: identityMap,
      });
      // The record's own fingerprint is that projection - the proof that the two paths agree.
      expect(record.fingerprint).toBe(v2);

      const unverified = unverifiedFingerprint(v2);
      await prisma.$executeRaw`
        INSERT INTO positions (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites,
                               gps_valid, attributes, fingerprint, device_time)
        VALUES (${device.id}::uuid, ${vehicle.id}::uuid, ${ts}, 24.706, ${record.position.longitude},
                ${record.position.speedKmh}, 0, 0, 9, true,
                ${JSON.stringify({ ...identityMap, batteryLevelPct: 78, gsmSignal: 19 })}::jsonb,
                ${unverified}, NULL)`;

      const res = await post(body);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ received: 1, stored: 0, duplicate: 1 });
      const rows = await prisma.position.findMany({ where: { deviceId: device.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0].fingerprint).toBe(unverified);
      // The record carries Traccar's id, so the claim "we hold it" is written once - not twice.
      expect(await prisma.traccarReceipt.count({ where: { deviceId: device.id, traccarPositionId: 7002n } })).toBe(1);
    } finally {
      await prisma.traccarReceipt.deleteMany({ where: { deviceId: device.id } });
      await prisma.position.deleteMany({ where: { deviceId: device.id } });
      await prisma.device.deleteMany({ where: { id: device.id } });
      await prisma.vehicle.deleteMany({ where: { id: vehicle.id } });
    }
  });

  it('keeps two records apart when the battery arrives from different sources', async () => {
    // Same instant, same position, and the same number 78 on the card - but one record reports it as a
    // Teltonika IO element (an identity input) and the other as Traccar's standard level (not one).
    // They are two records, and the displayed value matching must not merge them.
    const ts = '2026-12-14T09:27:00.000+00:00';
    const fromIo = forwarded({ id: 7201, ts, lat: 24.708 });
    (fromIo.position as { attributes?: Record<string, unknown> }).attributes = { sat: 8, ignition: true, io113: 78 };
    const fromStandard = forwarded({ id: 7202, ts, lat: 24.708 });
    (fromStandard.position as { attributes?: Record<string, unknown> }).attributes = { sat: 8, ignition: true, batteryLevel: 78 };

    const a = await post(fromIo);
    const b = await post(fromStandard);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(await a.json()).toMatchObject({ stored: 1 });
    expect(await b.json()).toMatchObject({ stored: 1 });

    const rows = await prisma.position.findMany({ where: { deviceId, ts: new Date('2026-12-14T09:27:00.000Z') } });
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.fingerprint)).size).toBe(2);
    // Both rows say batteryLevelPct = 78, which is exactly why the identity cannot be read off the card.
    for (const row of rows) expect((row.attributes as Record<string, unknown>).batteryLevelPct).toBe(78);
  });

  it('rebuilds the stored fingerprint from the identity projection of the row', async () => {
    // The proof the refingerprint tool depends on. Both rows at that instant show batteryLevelPct = 78;
    // only the one whose level came from Traccar's standard key has a stored map the identity never
    // hashed, so that is the row where rebuilding from the full map gives the wrong answer.
    const rows = await prisma.position.findMany({ where: { deviceId, ts: new Date('2026-12-14T09:27:00.000Z') } });
    expect(rows).toHaveLength(2);
    const base = (row: (typeof rows)[number], attributes: Record<string, AttributeValue>) => ({
      imei: IMEI,
      deviceTime: row.deviceTime ?? row.ts,
      fixTime: row.ts,
      latitude: row.lat,
      longitude: row.lon,
      speedKmh: row.speedKmh,
      gpsValid: row.gpsValid,
      attributes,
    });
    const fromStandard = rows.find((row) => {
      const attrs = row.attributes as Record<string, AttributeValue>;
      // The row whose displayed battery level is NOT an identity input: that is the one whose flat map
      // and recorded identity disagree, and the one this test is about.
      return attrs.batteryLevelPct === 78 && !('batteryLevelPct' in storedIdentityAttributes(attrs));
    });
    expect(fromStandard).toBeDefined();
    const attrs = fromStandard!.attributes as Record<string, AttributeValue>;
    // The recorded identity is what the row was hashed with.
    expect(positionFingerprintV2(base(fromStandard!, storedIdentityAttributes(attrs)))).toBe(fromStandard!.fingerprint);
    // The flat map is not: it carries the standard battery level the identity never covered.
    expect(positionFingerprintV2(base(fromStandard!, attrs))).not.toBe(fromStandard!.fingerprint);
  });

  it('recognises a row written by the base commit, from that commit\'s own parser output', async () => {
    // The fixture is the output of the parser at b1bacd0 - before the identity record existed and before
    // the Phase 1 sensor map: four attributes, and a v2 fingerprint. A record re-sent by this branch must
    // find that row, keep its fingerprint, and write one receipt.
    const fixture = baseFixture.valid;
    const ts = new Date(fixture.record.timestamp);
    const imei = fixture.record.identifier;
    const vehicle = await prisma.vehicle.create({ data: { name: 'Base truck', plate: 'BAS 001' } });
    const device = await prisma.device.create({ data: { imei, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06' } });
    try {
      // The identity this branch computes for the same payload is the one the base commit computed:
      // Phase 1 added stored attributes, not identity inputs.
      const parsed = parseForwardBody(fixture.payload);
      if (typeof parsed === 'string') throw new Error(parsed);
      expect(parsed.records[0].fingerprint).toBe(fixture.record.fingerprint);
      // The map grew, which is the point: the row below has the base commit's map, not this one.
      expect(Object.keys(parsed.records[0].position.attributes).sort()).not.toEqual(
        Object.keys(fixture.record.attributes).sort(),
      );

      await prisma.$executeRaw`
        INSERT INTO positions (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites,
                               gps_valid, attributes, fingerprint, device_time)
        VALUES (${device.id}::uuid, ${vehicle.id}::uuid, ${ts}, ${fixture.record.latitude}, ${fixture.record.longitude},
                ${fixture.record.speedKmh}, 0, 0, 9, ${fixture.record.gpsValid},
                ${JSON.stringify(fixture.record.attributes)}::jsonb, ${fixture.record.fingerprint}, ${new Date(fixture.record.deviceTime)})`;

      const res = await post(fixture.payload);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ received: 1, stored: 0, duplicate: 1 });
      const rows = await prisma.position.findMany({ where: { deviceId: device.id } });
      expect(rows).toHaveLength(1);
      // The historical fingerprint is preserved: nothing was rewritten.
      expect(rows[0].fingerprint).toBe(fixture.record.fingerprint);
      expect(await prisma.traccarReceipt.count({ where: { deviceId: device.id, traccarPositionId: 7301n } })).toBe(1);
    } finally {
      await prisma.traccarReceipt.deleteMany({ where: { deviceId: device.id } });
      await prisma.position.deleteMany({ where: { deviceId: device.id } });
      await prisma.device.deleteMany({ where: { id: device.id } });
      await prisma.vehicle.deleteMany({ where: { id: vehicle.id } });
    }
  });

  it('does not swallow the invalid twin of a base-commit row', async () => {
    // The same position from the same fixture, with the fix invalid. The base commit's fingerprint for it
    // is a different hash, so the row is not the same record: it is stored, and receipted separately.
    const valid = baseFixture.valid;
    const invalid = baseFixture.invalid;
    const ts = new Date(valid.record.timestamp);
    const imei = valid.record.identifier;
    expect(invalid.record.fingerprint).not.toBe(valid.record.fingerprint);
    const vehicle = await prisma.vehicle.create({ data: { name: 'Fix truck', plate: 'FIX 001' } });
    const device = await prisma.device.create({ data: { imei, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06' } });
    try {
      await prisma.$executeRaw`
        INSERT INTO positions (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites,
                               gps_valid, attributes, fingerprint, device_time)
        VALUES (${device.id}::uuid, ${vehicle.id}::uuid, ${ts}, ${valid.record.latitude}, ${valid.record.longitude},
                ${valid.record.speedKmh}, 0, 0, 9, ${valid.record.gpsValid},
                ${JSON.stringify(valid.record.attributes)}::jsonb, ${valid.record.fingerprint}, ${new Date(valid.record.deviceTime)})`;

      const res = await post(invalid.payload);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ received: 1, stored: 1 });
      const rows = await prisma.position.findMany({ where: { deviceId: device.id }, orderBy: { gpsValid: 'asc' } });
      expect(rows).toHaveLength(2);
      expect(rows.map((r) => r.gpsValid).sort()).toEqual([false, true]);
      // The invalid record has its own receipt; the row inserted above was written directly and has none.
      expect(await prisma.traccarReceipt.count({ where: { deviceId: device.id } })).toBe(1);
      expect(await prisma.traccarReceipt.count({ where: { deviceId: device.id, traccarPositionId: 7402n } })).toBe(1);
    } finally {
      await prisma.traccarReceipt.deleteMany({ where: { deviceId: device.id } });
      await prisma.position.deleteMany({ where: { deviceId: device.id } });
      await prisma.device.deleteMany({ where: { id: device.id } });
      await prisma.vehicle.deleteMany({ where: { id: vehicle.id } });
    }
  });

  it('takes a batch in one request', async () => {
    const body = [
      forwarded({ ts: '2026-12-14T10:00:30.000+00:00', lat: 24.714 }),
      forwarded({ ts: '2026-12-14T10:01:00.000+00:00', lat: 24.715 }),
      forwarded({ ts: '2026-12-14T10:01:30.000+00:00', lat: 24.716 }),
    ];
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ received: 3, stored: 3, duplicate: 0 });
  });

  it('keeps the good records of a mixed batch and writes no receipt for the refused one', async () => {
    // One page from a forwarder can hold a device's records next to a record that arrived under
    // another decoder. The stored rows and the receipts are counted in the database here, because
    // "the good records were not lost" is a claim about rows, not about a return value.
    const gt06Imei = '860000000000902';
    const vehicle = await prisma.vehicle.create({ data: { name: 'Mixed batch truck', plate: 'MIX 001' } });
    const gt06 = await prisma.device.create({
      data: { imei: gt06Imei, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06' },
    });
    process.env.PROTOCOL_ENFORCEMENT = '1';
    try {
      const rec = (id: number, ts: string, protocol: string | undefined) => {
        const body = forwarded({ id, ts, lat: 24.71 + id / 10000 });
        (body.position as { protocol?: string }).protocol = protocol;
        // This device's own Traccar id: the pairing check refuses a batch that names a Traccar id
        // another device already holds, which is the first thing this test found.
        (body.position as { deviceId?: number }).deviceId = 808;
        body.device = { id: 808, uniqueId: gt06Imei, name: gt06Imei };
        return body;
      };
      const res = await post([
        rec(301, '2026-12-14T11:00:00.000+00:00', 'gt06'), // the decoder this device is registered as
        rec(302, '2026-12-14T11:00:30.000+00:00', 'h02'), // another decoder's protocol
        rec(303, '2026-12-14T11:01:00.000+00:00', undefined), // names no protocol at all
      ]);
      expect(res.status).toBe(200);
      // The response reports counts, not per-record detail; the detail is counted in the database below.
      expect(await res.json()).toMatchObject({ received: 3, stored: 2 });

      const positions = await prisma.position.findMany({ where: { deviceId: gt06.id } });
      expect(positions).toHaveLength(2);
      const receipts = await prisma.traccarReceipt.findMany({ where: { deviceId: gt06.id } });
      // A receipt is what tells the replay reader this record is ours. The refused record must have
      // none: a receipt for a position that was never stored moves the cursor past it for good.
      expect(receipts.map((r) => Number(r.traccarPositionId)).sort()).toEqual([301, 303]);
    } finally {
      delete process.env.PROTOCOL_ENFORCEMENT;
      await prisma.position.deleteMany({ where: { deviceId: gt06.id } });
      await prisma.traccarReceipt.deleteMany({ where: { deviceId: gt06.id } });
      await prisma.device.deleteMany({ where: { id: gt06.id } });
      await prisma.vehicle.deleteMany({ where: { id: vehicle.id } });
    }
  });

  it('moves the vehicle state and marks the device seen for a record that is happening now', async () => {
    const now = new Date().toISOString();
    const live = { ...forwarded(), position: { ...forwarded().position, serverTime: now, deviceTime: now, fixTime: now } };
    expect(await (await post(live)).json()).toMatchObject({ stored: 1 });

    const device = await prisma.device.findUnique({ where: { imei: IMEI }, include: { vehicle: true } });
    expect(device?.lastSeenAt).not.toBeNull();
    expect(device?.vehicle?.lastLat).toBeCloseTo(24.7139022, 4);
    expect(device?.vehicle?.ignition).toBe(true);
  });

  it('marks a device online from a live connection whatever age the positions it uploads are', async () => {
    // A GT06 that calls now and sends its buffer is connected now. The age of the fix is a fact about
    // the device's clock and its backlog, not about whether it is on the network - which is why the
    // path decides this and not the gap between the fix time and now.
    const now = new Date().toISOString();
    // A known current state first, so "did not change" is a comparison against real values rather than
    // against a null that a broken update could not tell apart.
    expect(await (await post(forwarded({ ts: now, lat: 24.7139022, lon: 46.6756658, speed: 32.39742 }))).json())
      .toMatchObject({ stored: 1 });
    const deviceRow = await prisma.device.findUniqueOrThrow({ where: { imei: IMEI }, select: { id: true, vehicleId: true } });
    const live = await prisma.vehicle.findUniqueOrThrow({ where: { id: deviceRow.vehicleId! } });
    expect(live.lastPositionAt).not.toBeNull();
    // The device's own last contact before the historical record: the comparison below is against a
    // value this test set, not against the vehicle's clock.
    const seenBefore = (await prisma.device.findUniqueOrThrow({ where: { id: deviceRow.id }, select: { lastSeenAt: true } })).lastSeenAt;
    expect(seenBefore).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 30));

    // Then the device uploads a fix from its backlog, at a different place and speed, over the live path.
    const historical = forwarded({ ts: '2026-12-13T08:00:00.000+00:00', lat: 24.60, lon: 46.50, speed: 5 });
    expect(await (await post(historical)).json()).toMatchObject({ stored: 1 });

    const afterDevice = await prisma.device.findUniqueOrThrow({ where: { imei: IMEI }, select: { lastSeenAt: true } });
    expect(afterDevice.lastSeenAt).not.toBeNull();
    // The device connected again, so its own last contact moved - even though the fix it carried is a
    // day old.
    expect(afterDevice.lastSeenAt!.getTime()).toBeGreaterThan(seenBefore!.getTime());

    // The vehicle's own state is a different question, and a historical fix must not touch a single
    // field of it: the map keeps showing where the vehicle is now, not where it was yesterday.
    const after = await prisma.vehicle.findUniqueOrThrow({ where: { id: live.id } });
    expect(after.lastPositionAt?.toISOString()).toBe(live.lastPositionAt?.toISOString());
    expect(after.lastLat).toBe(live.lastLat);
    expect(after.lastLon).toBe(live.lastLon);
    expect(after.lastSpeedKmh).toBe(live.lastSpeedKmh);
    expect(after.lastHeading).toBe(live.lastHeading);
    expect(after.ignition).toBe(live.ignition);
    expect(after.lastAttributes).toEqual(live.lastAttributes);
    // And the historical row is stored, which is the point of accepting it at all.
    const stored = await prisma.position.count({ where: { deviceId: deviceRow.id } });
    expect(stored).toBeGreaterThanOrEqual(2);
  });

  it('answers 401 and writes nothing when the secret is wrong', async () => {
    const before = await prisma.position.count({ where: { deviceId } });
    const res = await post(forwarded({ ts: '2026-12-14T10:02:00.000+00:00' }), 'wrong');
    expect(res.status).toBe(401);
    expect(await prisma.position.count({ where: { deviceId } })).toBe(before);
  });

  it('answers 200 for an unregistered device and stores nothing, so the forwarder stops retrying', async () => {
    const unknown = {
      position: { ...forwarded().position, deviceTime: '2026-12-14T10:03:00.000+00:00', fixTime: '2026-12-14T10:03:00.000+00:00' },
      device: { id: 9, uniqueId: '860000000000999' },
    };
    const res = await post(unknown);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ received: 1, stored: 0, rejected: 1 });
  });

  it('stops storing for a device that was switched off', async () => {
    await prisma.device.update({ where: { imei: IMEI }, data: { enabled: false } });
    const res = await post(forwarded({ ts: '2026-12-14T10:04:00.000+00:00' }));
    expect(await res.json()).toMatchObject({ received: 1, stored: 0, rejected: 1 });
    await prisma.device.update({ where: { imei: IMEI }, data: { enabled: true } });
  });

  // Phase 2 turns this on: until the primary key includes the fingerprint, two different records at
  // one instant for one device are one row.
  it('stores two different records that share a timestamp, neither as a duplicate', async () => {
    // A device can send two events inside the same millisecond. They are two records, and the
    // identity key (device, time, fingerprint) is what makes that true in the database.
    const ts = '2026-12-14T10:05:00.000+00:00';
    const first = await post(forwarded({ ts, lat: 24.72, lon: 46.68 }));
    const second = await post(forwarded({ ts, lat: 24.73, lon: 46.69 }));
    expect(await first.json()).toMatchObject({ stored: 1, duplicate: 0 });
    expect(await second.json()).toMatchObject({ stored: 1, duplicate: 0 });
    const rows = await prisma.position.findMany({ where: { deviceId, ts: new Date(ts) } });
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.fingerprint)).size).toBe(2);
  });

  it('rejects a body that is not JSON', async () => {
    const res = await fetch(`${base}/ingest/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-awcit-forward-secret': SECRET },
      body: 'not json',
    });
    expect(res.status).toBe(400);
  });
});

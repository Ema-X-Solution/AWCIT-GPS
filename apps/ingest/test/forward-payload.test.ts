import { positionFingerprint, positionFingerprintV2 } from '@awcit/core';
import { parseForwardBody, toForwardRecord, TraccarForwardBody } from '../src/forward/traccar-payload';

/** Exactly what Traccar 6.18.1 posts with forward.type=json, captured from a simulated FMB920. */
const captured: TraccarForwardBody = {
  position: {
    id: 0,
    attributes: {
      priority: 1,
      sat: 9,
      event: 0,
      ignition: true,
      io113: 85,
      power: 12.4,
      battery: 4.1,
      distance: 0.0,
      totalDistance: 0.0,
      motion: true,
    },
    deviceId: 3,
    protocol: 'teltonika',
    serverTime: '2026-12-14T22:34:28.253+00:00',
    deviceTime: '2026-12-14T22:34:28.250+00:00',
    fixTime: '2026-12-14T22:34:28.250+00:00',
    valid: true,
    latitude: 24.7139022,
    longitude: 46.6756658,
    altitude: 10.0,
    speed: 32.397420000000004,
    course: 48.0,
    address: null,
    accuracy: 0.0,
    network: null,
    geofenceIds: null,
  },
  device: { id: 3, name: '860000000000003', uniqueId: '860000000000003', status: 'online' },
};

describe('a forwarded Traccar position', () => {
  it('reads the wrapper the forwarder sends', () => {
    const { records, rejected } = parseForwardBody(captured);
    expect(rejected).toEqual([]);
    expect(records).toHaveLength(1);
    const record = records[0];
    expect(record.identifier).toBe('860000000000003');
    // Knots in, km/h out: the device reported 60 km/h.
    expect(record.position.speedKmh).toBeCloseTo(60, 1);
    expect(record.position.latitude).toBeCloseTo(24.7139022, 6);
    expect(record.position.heading).toBe(48);
    expect(record.position.satellites).toBe(9);
    expect(record.position.gpsValid).toBe(true);
    expect(record.position.timestamp.toISOString()).toBe('2026-12-14T22:34:28.250Z');
    // Traccar had not stored the row yet when it forwarded it, so there is no id to key on.
    expect(record.traccarPositionId).toBeNull();
    expect(record.traccarDeviceId).toBe(3);
  });

  it('keeps the values the dashboard reads', () => {
    const { records } = parseForwardBody(captured);
    const attributes = records[0].position.attributes;
    expect(attributes.ignition).toBe(true);
    expect(attributes.movement).toBe(true);
    expect(attributes.externalVoltageMv).toBe(12400);
    expect(attributes.batteryVoltageMv).toBe(4100);
    expect(attributes.batteryLevelPct).toBe(85);
  });

  it('accepts an array of records, as a batch upload or a replay run sends', () => {
    const { records, rejected } = parseForwardBody([captured, captured, captured]);
    expect(rejected).toEqual([]);
    expect(records).toHaveLength(3);
  });

  it('accepts a bare position when the caller supplies the IMEI', () => {
    const record = toForwardRecord(captured.position ?? {}, undefined, '860000000000003');
    expect(typeof record).not.toBe('string');
    if (typeof record === 'string') return;
    expect(record.identifier).toBe('860000000000003');
  });

  it('rejects a record with no IMEI', () => {
    const { records, rejected } = parseForwardBody({ position: captured.position });
    expect(records).toEqual([]);
    expect(rejected).toMatchObject([{ reason: 'invalid-identifier', detail: 'no identifier' }]);
    // The payload rides along so the caller can dead-letter it rather than drop it silently.
    expect(rejected[0].payload).toBeTruthy();
  });

  it('rejects coordinates that are not on earth', () => {
    const broken = { ...captured, position: { ...captured.position, latitude: 120 } };
    const { records, rejected } = parseForwardBody(broken);
    expect(records).toEqual([]);
    expect(rejected[0].reason).toBe('bad-coordinates');
  });

  it('rejects a record with no usable time', () => {
    const broken = { ...captured, position: { ...captured.position, fixTime: 'not a time', deviceTime: undefined } };
    const { records, rejected } = parseForwardBody(broken);
    expect(records).toEqual([]);
    expect(rejected[0].reason).toBe('missing-time');
  });

  it('treats a position with no fix as no marker', () => {
    const noFix = { ...captured, position: { ...captured.position, valid: false, attributes: { ...captured.position?.attributes, sat: 0 } } };
    const { records } = parseForwardBody(noFix);
    expect(records[0].position.gpsValid).toBe(false);
  });
});

describe('the dedupe fingerprint', () => {
  const base = {
    imei: '860000000000003',
    deviceTime: new Date('2026-12-14T22:34:28.250Z'),
    fixTime: new Date('2026-12-14T22:34:28.250Z'),
    latitude: 24.7139022,
    longitude: 46.6756658,
    speedKmh: 32.39742 * 1.852,
  };

  it('is the same for the same record however the timestamp was written', () => {
    const forwarded = parseForwardBody(captured).records[0];
    const replayed = toForwardRecord({ ...captured.position, id: 991 }, undefined, '860000000000003');
    expect(typeof replayed).not.toBe('string');
    if (typeof replayed === 'string') return;
    expect(replayed.fingerprint).toBe(forwarded.fingerprint);
    // The replay carries Traccar's stored id, which the live forward did not have.
    expect(replayed.traccarPositionId).toBe(BigInt(991));
  });

  it('changes when the record changes', () => {
    expect(positionFingerprint({ ...base, latitude: base.latitude + 0.00001 })).not.toBe(positionFingerprint(base));
    expect(positionFingerprint({ ...base, speedKmh: base.speedKmh + 1 })).not.toBe(positionFingerprint(base));
    expect(positionFingerprint({ ...base, deviceTime: new Date('2026-12-14T22:34:28.251Z') })).not.toBe(positionFingerprint(base));
    expect(positionFingerprint({ ...base, imei: '860000000000004' })).not.toBe(positionFingerprint(base));
  });

  it('separates two records that share a timestamp but differ in content', () => {
    // The reason the fingerprint is not IMEI + fixTime + deviceTime: a device can send two events in
    // the same second, and they are two records.
    const a = positionFingerprint(base);
    const b = positionFingerprint({ ...base, latitude: 24.72, longitude: 46.68 });
    expect(a).not.toBe(b);
  });
});

/**
 * The validity matrix, on the path that had the defect. Each case is a body Traccar really sends for a
 * protocol that does or does not report satellites.
 */
describe('validity on the forward path', () => {
  const position = (patch: Record<string, unknown>) => ({
    ...captured,
    position: { ...captured.position, ...patch } as NonNullable<TraccarForwardBody['position']>,
  });
  const attributesWithout = (...keys: string[]) => {
    const attributes = { ...captured.position?.attributes };
    for (const key of keys) delete attributes[key];
    return attributes;
  };

  it('keeps a record whose protocol sends no satellite count', () => {
    const { records, rejected } = parseForwardBody(position({ attributes: attributesWithout('sat') }));
    expect(rejected).toEqual([]);
    expect(records[0].position.gpsValid).toBe(true);
    expect(records[0].position.satellites).toBeNull();
    // Same speed the device reported: a valid fix keeps its speed.
    expect(records[0].position.speedKmh).toBeCloseTo(60, 1);
  });

  it('keeps a record that sends neither a satellite count nor a validity flag', () => {
    const { records } = parseForwardBody(position({
      attributes: attributesWithout('sat'),
      valid: undefined,
    }));
    expect(records[0].position.gpsValid).toBe(true);
    expect(records[0].position.satellites).toBeNull();
  });

  it('treats a reported count of zero as no fix, and keeps no speed for it', () => {
    const { records } = parseForwardBody(position({ attributes: { ...captured.position?.attributes, sat: 0 } }));
    expect(records[0].position.gpsValid).toBe(false);
    expect(records[0].position.satellites).toBe(0);
    expect(records[0].position.speedKmh).toBe(0);
  });

  it('treats valid = false as no fix even with satellites', () => {
    const { records } = parseForwardBody(position({ valid: false }));
    expect(records[0].position.gpsValid).toBe(false);
    expect(records[0].position.satellites).toBe(9);
    expect(records[0].position.speedKmh).toBe(0);
  });

  it('does not accept the (0, 0) placeholder as a position', () => {
    // A tracker without a fix reports 0/0; it is not a place on the map, so the record is refused
    // with the same reason as a latitude off the earth instead of being stored as a flagged row.
    const { records, rejected } = parseForwardBody(position({ latitude: 0, longitude: 0 }));
    expect(records).toEqual([]);
    expect(rejected[0].reason).toBe('bad-coordinates');
  });

  it('rejects a coordinate that is not on earth before any of this', () => {
    // The adapter is the first gate: an out-of-range record never reaches resolveFix, and the caller
    // gets a reason it can count.
    for (const patch of [{ longitude: -190 }, { latitude: 91 }, { latitude: -90.5 }]) {
      const { records, rejected } = parseForwardBody(position(patch));
      expect(records).toEqual([]);
      expect(rejected[0].reason).toBe('bad-coordinates');
    }
  });

  it('rejects a coordinate that is not a number at all', () => {
    // JSON cannot carry NaN or Infinity, so what a payload really carries is a string or null.
    for (const patch of [{ latitude: 'NaN' }, { longitude: null }, { latitude: '24.7' }]) {
      const { records, rejected } = parseForwardBody(position(patch));
      expect(records).toEqual([]);
      expect(rejected[0].reason).toBe('bad-coordinates');
    }
  });
});

describe('the v2 identity on the forward path', () => {
  it('hashes only the attributes both paths agree on', () => {
    const forwarded = parseForwardBody(captured).records[0];
    const identity = {
      imei: forwarded.identifier,
      deviceTime: forwarded.deviceTime as Date,
      fixTime: forwarded.position.timestamp,
      latitude: forwarded.position.latitude,
      longitude: forwarded.position.longitude,
      speedKmh: forwarded.position.speedKmh,
      attributes: forwarded.position.attributes,
    };
    expect(forwarded.fingerprint).toBe(positionFingerprintV2(identity));
    // The same record as the device socket would describe it: raw IO ids, no gsmSignal.
    const asSocket = {
      ...identity,
      attributes: {
        eventIoId: 239,
        io_113: 85,
        io_239: 1,
        io_240: 1,
        io_66: 12400,
        io_67: 4100,
        batteryLevelPct: 85,
        batteryVoltageMv: 4100,
        externalVoltageMv: 12400,
        ignition: true,
        movement: true,
      },
    };
    expect(forwarded.fingerprint).toBe(positionFingerprintV2(asSocket));
    // And the v1 value it would have had, which is what a pre-v2 row still holds.
    expect(forwarded.fingerprint).not.toBe(positionFingerprint(identity));
  });
});

/**
 * The raw IO keys the dashboard reads, written by the forward path.
 *
 * The socket decoder stores every Teltonika IO element as `io_<id>` next to its readable name, and the
 * vehicle card and CARD_IO read those keys for the power-source line and the odometer row. Traccar
 * normalizes the same elements into its own names (`power`, `battery`, `io113`, `odometer`), so a
 * Teltonika record that arrives through the gateway has to write the raw keys back from them - or the
 * same car shows less after the move while every value is still stored under a name nobody reads.
 */
describe('the raw IO keys a Teltonika card reads', () => {
  const teltonika: TraccarForwardBody = {
    position: {
      id: 0,
      protocol: 'teltonika',
      deviceTime: '2026-12-22T16:51:11.867+00:00',
      fixTime: '2026-12-22T16:51:11.867+00:00',
      valid: true,
      latitude: 24.7139022,
      longitude: 46.6756658,
      altitude: 10,
      speed: 22.678194,
      course: 90,
      attributes: {
        priority: 1,
        sat: 9,
        event: 0,
        ignition: true,
        io113: 85,
        power: 12.345,
        battery: 4.1,
        odometer: 1234567,
        motion: true,
        rssi: 70,
      },
    },
    device: { id: 1, uniqueId: '869000000000123' },
  };

  it("writes io_239, io_66, io_67, io_113, io_16, io_240 and io_21 from Traccar's names", () => {
    const record = toForwardRecord(teltonika.position!, teltonika.device);
    if (typeof record === 'string') throw new Error(record);
    expect(record.position.attributes).toMatchObject({
      io_239: 1,
      io_66: 12345,
      io_67: 4100,
      io_113: 85,
      io_16: 1234567,
      io_240: 1,
      io_21: 70,
    });
    // The named values are unchanged, and the odometer is still where the reports read it.
    expect(record.position.attributes).toMatchObject({
      ignition: true,
      externalVoltageMv: 12345,
      batteryVoltageMv: 4100,
      batteryLevelPct: 85,
      odometerM: 1234567,
      totalOdometerM: 1234567,
    });
  });

  it('adds no raw Teltonika keys to a record another protocol decoded', () => {
    const gt06: TraccarForwardBody = {
      position: { ...teltonika.position!, protocol: 'gt06' },
      device: teltonika.device,
    };
    const record = toForwardRecord(gt06.position!, gt06.device);
    if (typeof record === 'string') throw new Error(record);
    const rawIo = Object.keys(record.position.attributes).filter((k) => k.startsWith('io_'));
    expect(rawIo).toEqual([]);
  });
});

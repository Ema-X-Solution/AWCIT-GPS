import { positionFingerprint } from '@awcit/core';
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
    expect(record.imei).toBe('860000000000003');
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
    expect(record.imei).toBe('860000000000003');
  });

  it('rejects a record with no IMEI', () => {
    const { records, rejected } = parseForwardBody({ position: captured.position });
    expect(records).toEqual([]);
    expect(rejected).toEqual([{ reason: 'missing-imei', detail: 'no imei' }]);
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

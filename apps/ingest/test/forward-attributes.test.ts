import { parseForwardBody, TraccarForwardBody } from '../src/forward/traccar-payload';

/**
 * The sensor map, and the identity it must not move.
 *
 * The fingerprints pinned in this file were produced by the code as it stood before this change, from
 * the same three payloads. They are the proof that reading `batteryLevel`, `odometer` and the rest
 * changes what a vehicle card shows without changing which row an already-stored record is: the
 * identity hashes the five values both ingest paths agreed on, and those five are still computed from
 * the same source keys. If one of these assertions fails, the change has made a replay duplicate
 * history that is already in the database.
 */
const body = (attributes: Record<string, unknown>, overrides: Record<string, unknown> = {}): TraccarForwardBody => ({
  position: {
    id: 0,
    attributes,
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
    ...overrides,
  },
  device: { id: 7, uniqueId: '869000000000555' },
});

const first = (attributes: Record<string, unknown>, overrides?: Record<string, unknown>) => {
  const { records, rejected } = parseForwardBody(body(attributes, overrides));
  expect(rejected).toEqual([]);
  return records[0];
};

describe('a forwarded position, by device family', () => {
  it('Teltonika through Traccar reads exactly as it did, and keeps the IO it used to throw away', () => {
    const record = first({ sat: 9, ignition: true, io113: 85, power: 12.4, battery: 4.1, motion: true, event: 0 });
    expect(record.fingerprint).toBe('v2:2148906bc8666ceab7fb5d872c53d3bdb0d33d9b75283fea90c7f71fa98f57ab');
    expect(record.position.attributes).toMatchObject({
      ignition: true,
      movement: true,
      externalVoltageMv: 12400,
      batteryVoltageMv: 4100,
      batteryLevelPct: 85,
      'raw.event': 0,
    });
  });

  it('a GT06-style family now reports battery, odometer, fuel, driver and VIN', () => {
    const record = first({
      sat: 7, ignition: true, batteryLevel: 78, odometer: 123456, fuelLevel: 41,
      rssi: 19, driverUniqueId: 'D-77', vin: 'JT1234567890',
    });
    expect(record.fingerprint).toBe('v2:ecc72d19f07d9055fdebc865fc014b211ca4073709dc45cbd88dd93356b15cc2');
    expect(record.position.attributes).toEqual({
      ignition: true,
      gsmSignal: 19,
      batteryLevelPct: 78,
      odometerM: 123456,
      fuelLevelPct: 41,
      driverId: 'D-77',
      vin: 'JT1234567890',
      // The identity inputs, recorded so a stored row can rebuild its own fingerprint.
      v2IdentityAttributes: JSON.stringify({ ignition: true }),
    });
  });

  it('a family that reports none of it keeps its own keys under raw, and no battery at all', () => {
    const record = first({ sat: 5, alarm: 'sos', input: 3 });
    expect(record.fingerprint).toBe('v2:2d78d80a54ed9960d172cb33e15684e7df478e26ce02ab4b1bbbec9a5951bc9e');
    expect(record.position.attributes).toEqual({
      // No identity attribute was reported, so the recorded map is empty - and still recorded, because
      // "this record had no identity inputs" is itself the fact the rebuild needs.
      v2IdentityAttributes: '{}',
      'raw.alarm': 'sos',
      'raw.input': 3,
    });
    // Absent, not zero: a device that never reported a battery level must not look like 0%.
    expect(record.position.attributes.batteryLevelPct).toBeUndefined();
  });

  it('a reported zero is a value', () => {
    const record = first({ batteryLevel: 0, fuelLevel: 0 });
    expect(record.position.attributes.batteryLevelPct).toBe(0);
    expect(record.position.attributes.fuelLevelPct).toBe(0);
  });

  it('prefers the Teltonika IO element when a device reports both', () => {
    const record = first({ io113: 85, batteryLevel: 60 });
    expect(record.position.attributes.batteryLevelPct).toBe(85);
  });

  it('keeps the raw bag bounded, whatever the decoder sends', () => {
    const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, i]));
    const record = first({ ...many, image: 'data:image/jpeg;base64,AAAA' });
    const rawKeys = Object.keys(record.position.attributes).filter((k) => k.startsWith('raw.'));
    expect(rawKeys.length).toBeLessThanOrEqual(64);
    expect(record.position.attributes['raw.image']).toBeUndefined();
  });

  it('leaves the identity alone when only a new sensor changes', () => {
    // Two records at one instant that differ only in a value outside the identity are one record,
    // exactly as they were before this change: that is the rule the primary key was built on.
    const withBattery = first({ batteryLevel: 78, odometer: 1 });
    const withOtherBattery = first({ batteryLevel: 79, odometer: 2 });
    expect(withBattery.fingerprint).toBe(withOtherBattery.fingerprint);
    // A record that differs in a value the identity does cover is still two records.
    const on = first({ ignition: true });
    const off = first({ ignition: false });
    expect(on.fingerprint).not.toBe(off.fingerprint);
  });
});

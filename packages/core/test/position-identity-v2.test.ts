import {
  FINGERPRINT_V2_PREFIX,
  IDENTITY_ATTRIBUTES,
  identityAttributes,
  isV2Fingerprint,
  positionFingerprint,
  positionFingerprintV2,
  storedIdentityAttributes,
  v1AttributeMap,
  v2FingerprintHash,
  V2_IDENTITY_ATTRIBUTES_KEY,
} from '@awcit/core';

/**
 * The v2 identity exists for one reason: one record has to have one identity whichever path delivered
 * it. These tests are that rule, written from the two payloads the two paths really produce.
 */
describe('position identity v2', () => {
  const base = {
    imei: '860000000000123',
    deviceTime: new Date('2026-12-15T10:00:00.250Z'),
    fixTime: new Date('2026-12-15T10:00:00.250Z'),
    latitude: 24.7139022,
    longitude: 46.6756658,
    speedKmh: 60,
  };

  /** What the device socket stores: raw IO ids, the readable names, and the event IO id. */
  const socketAttributes = {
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
  };

  /** What the Traccar forward stores for the same record: the names, plus a field of its own decoder. */
  const forwardAttributes = {
    batteryLevelPct: 85,
    batteryVoltageMv: 4100,
    externalVoltageMv: 12400,
    gsmSignal: 4,
    ignition: true,
    movement: true,
  };

  it('does not hash a field the server can synthesise', () => {
    // Traccar 6.18.1 sets motion=true from its own motion detection when a packet carries no IO 240, so
    // a record with movement and one without are the same record when nothing else differs.
    const withMovement = positionFingerprintV2({ ...base, attributes: { ...socketAttributes, movement: true } });
    const without = { ...socketAttributes } as Record<string, number | boolean>;
    delete without.movement;
    expect(positionFingerprintV2({ ...base, attributes: without })).toBe(withMovement);
  });

  it('gives one record one identity, whichever path described it', () => {
    expect(positionFingerprintV2({ ...base, attributes: socketAttributes }))
      .toBe(positionFingerprintV2({ ...base, attributes: forwardAttributes }));
  });

  it('is not what v1 produced, so the two rules cannot be confused', () => {
    const v2 = positionFingerprintV2({ ...base, attributes: socketAttributes });
    expect(isV2Fingerprint(v2)).toBe(true);
    expect(v2.startsWith(FINGERPRINT_V2_PREFIX)).toBe(true);
    expect(v2FingerprintHash(v2)).toHaveLength(64);
    expect(isV2Fingerprint(positionFingerprint({ ...base, attributes: socketAttributes }))).toBe(false);
    expect(v2FingerprintHash(positionFingerprint({ ...base, attributes: socketAttributes }))).toBeNull();
  });

  it('ignores a signal only one decoder reports, in either direction', () => {
    const withSignal = positionFingerprintV2({ ...base, attributes: { ...forwardAttributes, gsmSignal: 4 } });
    const withoutSignal = positionFingerprintV2({ ...base, attributes: { ...forwardAttributes, gsmSignal: 0 } });
    const absent = positionFingerprintV2({
      ...base,
      attributes: { batteryLevelPct: 85, batteryVoltageMv: 4100, externalVoltageMv: 12400, ignition: true, movement: true },
    });
    expect(withSignal).toBe(withoutSignal);
    expect(withSignal).toBe(absent);
  });

  it('ignores a sensor only one decoder translates', () => {
    const withOdometer = positionFingerprintV2({
      ...base,
      attributes: { ...socketAttributes, io_16: 12345, totalOdometerM: 12345 },
    });
    expect(withOdometer).toBe(positionFingerprintV2({ ...base, attributes: socketAttributes }));
  });

  it('treats a key one path does not report as a difference, not as an absence to skip', () => {
    // Presence is part of the value, on purpose: a key that is missing on one side may be a record
    // that never carried it, and merging the two would lose one of them.
    const full = positionFingerprintV2({ ...base, attributes: socketAttributes });
    for (const key of IDENTITY_ATTRIBUTES) {
      const missing: Record<string, number | boolean> = { ...socketAttributes };
      delete missing[key];
      expect(positionFingerprintV2({ ...base, attributes: missing })).not.toBe(full);
    }
  });

  it('separates records that differ in any attribute both paths agree on', () => {
    const variants = [
      { ignition: false },
      { externalVoltageMv: 0 },
      { batteryVoltageMv: 0 },
      { batteryLevelPct: 84 },
    ];
    const seen = new Set([positionFingerprintV2({ ...base, attributes: socketAttributes })]);
    for (const variant of variants) {
      seen.add(positionFingerprintV2({ ...base, attributes: { ...socketAttributes, ...variant } }));
    }
    expect(seen.size).toBe(variants.length + 1);
  });

  it('separates records that differ in position, speed, time or device', () => {
    const a = positionFingerprintV2({ ...base, attributes: socketAttributes });
    const b = positionFingerprintV2({ ...base, latitude: 24.7139023, attributes: socketAttributes });
    const c = positionFingerprintV2({ ...base, longitude: 46.6756659, attributes: socketAttributes });
    const d = positionFingerprintV2({ ...base, speedKmh: 61, attributes: socketAttributes });
    const e = positionFingerprintV2({
      ...base,
      deviceTime: new Date('2026-12-15T10:00:00.251Z'),
      attributes: socketAttributes,
    });
    const f = positionFingerprintV2({ ...base, imei: '860000000000124', attributes: socketAttributes });
    expect(new Set([a, b, c, d, e, f]).size).toBe(6);
  });

  it('is stable under attribute order and float noise', () => {
    const reordered = Object.fromEntries(Object.entries(socketAttributes).reverse());
    expect(positionFingerprintV2({ ...base, attributes: reordered }))
      .toBe(positionFingerprintV2({ ...base, attributes: socketAttributes }));
    expect(positionFingerprintV2({ ...base, latitude: base.latitude + 1e-9, attributes: socketAttributes }))
      .toBe(positionFingerprintV2({ ...base, attributes: socketAttributes }));
  });

  it('reads only the agreed attributes out of a payload', () => {
    expect(identityAttributes(socketAttributes)).toBe(identityAttributes(forwardAttributes));
    expect(identityAttributes(socketAttributes)).toBe(
      'batteryLevelPct=85.000000,batteryVoltageMv=4100.000000,externalVoltageMv=12400.000000,ignition=true',
    );
    for (const key of Object.keys(socketAttributes)) {
      const hashed = (IDENTITY_ATTRIBUTES as readonly string[]).includes(key);
      const value = (socketAttributes as Record<string, number | boolean>)[key];
      expect(identityAttributes({ [key]: value }).includes(`${key}=`)).toBe(hashed);
    }
  });
});

describe('the reserved identity record', () => {
  it('does not leak into a v1 rebuild, so an old row stays recognisable to itself', () => {
    const attributes = { ignition: true, gsmSignal: 19, 'raw.alarm': 'sos' };
    const withReserved = { ...attributes, [V2_IDENTITY_ATTRIBUTES_KEY]: JSON.stringify({ ignition: true }) };
    // The v1 hash was built before the reserved key existed; a row carrying it now must still produce
    // the map that hash was computed from.
    expect(v1AttributeMap(withReserved)).toEqual(attributes);
    expect(v1AttributeMap(attributes)).toEqual(attributes);
  });

  it('gives the rebuild the identity inputs the row recorded', () => {
    const identity = { ignition: true, batteryVoltageMv: 4100 };
    const stored = { ...identity, batteryLevelPct: 85, [V2_IDENTITY_ATTRIBUTES_KEY]: JSON.stringify(identity) };
    expect(storedIdentityAttributes(stored)).toEqual(identity);
    // A row written before the key existed falls back to the flat identity keys - which is the exact
    // case the reserved key exists for: a stored battery level that was never part of the identity.
    expect(storedIdentityAttributes({ ...identity, batteryLevelPct: 85 })).toEqual({ ...identity, batteryLevelPct: 85 });
    // A malformed record falls back to the flat identity keys instead of throwing inside a rebuild -
    // which is the rule historical rows use, so the fallback is the same code path.
    expect(storedIdentityAttributes({ ...identity, [V2_IDENTITY_ATTRIBUTES_KEY]: 'not json' })).toEqual(identity);
  });
});

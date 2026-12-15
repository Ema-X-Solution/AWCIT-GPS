import { positionFingerprint } from '@awcit/core';

/**
 * The rule the schema now enforces, at the level of the identity itself: two records a device sends
 * inside the same millisecond are two records, and the same record delivered twice is one.
 */
describe('position identity', () => {
  const base = {
    imei: '860000000000123',
    deviceTime: new Date('2026-12-15T10:00:00.250Z'),
    fixTime: new Date('2026-12-15T10:00:00.250Z'),
    latitude: 24.7139022,
    longitude: 46.6756658,
    speedKmh: 60,
    attributes: { ignition: true, satellites: 9, externalVoltageMv: 12400 },
  };

  it('is stable for the same record', () => {
    expect(positionFingerprint(base)).toBe(positionFingerprint({ ...base, attributes: { externalVoltageMv: 12400, satellites: 9, ignition: true } }));
  });

  it('separates two records that share a timestamp but differ in position', () => {
    const a = positionFingerprint(base);
    const b = positionFingerprint({ ...base, latitude: 24.7139023 });
    expect(a).not.toBe(b);
    expect(a).not.toBe(positionFingerprint({ ...base, longitude: 46.6756659 }));
  });

  it('separates two records that share everything but the sensor payload', () => {
    const a = positionFingerprint(base);
    const b = positionFingerprint({ ...base, attributes: { ...base.attributes, ignition: false } });
    const c = positionFingerprint({ ...base, attributes: { ...base.attributes, externalVoltageMv: 0 } });
    expect(new Set([a, b, c]).size).toBe(3);
  });

  it('separates two devices reporting the same moment', () => {
    expect(positionFingerprint(base)).not.toBe(positionFingerprint({ ...base, imei: '860000000000124' }));
  });

  it('ignores float noise below coordinate and speed precision', () => {
    expect(positionFingerprint({ ...base, latitude: base.latitude + 1e-9 })).toBe(positionFingerprint(base));
    expect(positionFingerprint({ ...base, speedKmh: base.speedKmh + 1e-7 })).toBe(positionFingerprint(base));
  });
});

import { resolveFix } from '@awcit/core';

/**
 * One rule, both paths. Each case is a record a real payload produces, and the expected verdict is
 * the one the dashboard needs: a record with a usable fix is a position, a record without one is
 * stored but never moves a marker, and a protocol that does not report satellites is not read as one
 * that reported zero.
 */
describe('the fix rule both ingest paths share', () => {
  const at = { latitude: 24.7139022, longitude: 46.6756658, speedKmh: 90 };

  it('keeps a record whose protocol reports satellites and a fix', () => {
    expect(resolveFix({ ...at, satellites: 9, valid: true })).toEqual({
      gpsValid: true, satellites: 9, speedKmh: 90,
    });
  });

  it('treats an unreported satellite count as unknown, not as zero', () => {
    // The case that lost every record from a protocol without a satellite count.
    expect(resolveFix({ ...at, satellites: null })).toEqual({ gpsValid: true, satellites: null, speedKmh: 90 });
    expect(resolveFix({ ...at })).toEqual({ gpsValid: true, satellites: null, speedKmh: 90 });
  });

  it('treats a reported count of zero as no fix, and keeps no speed for it', () => {
    expect(resolveFix({ ...at, satellites: 0, valid: true })).toEqual({
      gpsValid: false, satellites: 0, speedKmh: 0,
    });
  });

  it('lets the device say the fix is bad even with satellites', () => {
    expect(resolveFix({ ...at, satellites: 9, valid: false })).toEqual({
      gpsValid: false, satellites: 9, speedKmh: 0,
    });
  });

  it('does not read a missing validity flag as a claim either way', () => {
    expect(resolveFix({ ...at, satellites: 9 }).gpsValid).toBe(true);
    expect(resolveFix({ ...at, satellites: 9, valid: null }).gpsValid).toBe(true);
  });

  it('handles a record with neither flag nor count, which is the case the code used to assume', () => {
    // Nothing to trust but the coordinates: they are on earth and not the (0, 0) placeholder.
    expect(resolveFix({ ...at })).toEqual({ gpsValid: true, satellites: null, speedKmh: 90 });
  });

  it('never accepts the (0, 0) placeholder as a position', () => {
    expect(resolveFix({ latitude: 0, longitude: 0, speedKmh: 90, satellites: 9, valid: true })).toEqual({
      gpsValid: false, satellites: 9, speedKmh: 0,
    });
    // One zero coordinate on its own is a real place (the equator, the meridian).
    expect(resolveFix({ latitude: 0, longitude: 46.6, speedKmh: 90, satellites: 9 }).gpsValid).toBe(true);
  });

  it('refuses a coordinate that is not on earth, whatever the caller did', () => {
    expect(resolveFix({ latitude: 91, longitude: 46.6, speedKmh: 90, satellites: 9 }).gpsValid).toBe(false);
    expect(resolveFix({ latitude: -90.5, longitude: 46.6, speedKmh: 90, satellites: 9 }).gpsValid).toBe(false);
    expect(resolveFix({ latitude: 24.7, longitude: 181, speedKmh: 90, satellites: 9 }).gpsValid).toBe(false);
    expect(resolveFix({ latitude: 24.7, longitude: -180.5, speedKmh: 90, satellites: 9 }).gpsValid).toBe(false);
    // The edges themselves are real places.
    expect(resolveFix({ latitude: 90, longitude: 180, speedKmh: 0, satellites: 9 }).gpsValid).toBe(true);
    expect(resolveFix({ latitude: -90, longitude: -180, speedKmh: 0, satellites: 9 }).gpsValid).toBe(true);
  });

  it('refuses a coordinate that is not a number', () => {
    expect(resolveFix({ latitude: NaN, longitude: 46.6, speedKmh: 90, satellites: 9 }).gpsValid).toBe(false);
    expect(resolveFix({ latitude: 24.7, longitude: Infinity, speedKmh: 90, satellites: 9 }).gpsValid).toBe(false);
    expect(resolveFix({ latitude: -Infinity, longitude: 46.6, speedKmh: 90, satellites: 9 }).gpsValid).toBe(false);
  });

  it('does not believe a satellite count that is not a whole, non-negative number', () => {
    expect(resolveFix({ ...at, satellites: 1.5 }).satellites).toBeNull();
    expect(resolveFix({ ...at, satellites: -3 }).satellites).toBeNull();
    expect(resolveFix({ ...at, satellites: Number.NaN }).satellites).toBeNull();
    expect(resolveFix({ ...at, satellites: Number.POSITIVE_INFINITY }).satellites).toBeNull();
    // The count was the nonsense, not the position: the fix stays usable.
    expect(resolveFix({ ...at, satellites: 1.5 }).gpsValid).toBe(true);
    expect(resolveFix({ ...at, satellites: 0 }).gpsValid).toBe(false);
    expect(resolveFix({ ...at, satellites: 12 }).satellites).toBe(12);
  });

  it('never keeps a speed that is not a number', () => {
    expect(resolveFix({ ...at, speedKmh: Number.NaN, satellites: 9 }).speedKmh).toBe(0);
    expect(resolveFix({ ...at, speedKmh: -5, satellites: 9 }).speedKmh).toBe(0);
    expect(resolveFix({ ...at, speedKmh: Number.POSITIVE_INFINITY, satellites: 9 }).speedKmh).toBe(0);
  });

  it('applies the same speed policy to both paths', () => {
    // The device path used to zero the speed and the forward path kept it, for one record.
    const deviceSide = resolveFix({ ...at, satellites: 0 });
    const forwardSide = resolveFix({ ...at, satellites: 0, valid: true });
    expect(deviceSide.speedKmh).toBe(forwardSide.speedKmh);
    expect(deviceSide.gpsValid).toBe(forwardSide.gpsValid);
  });
});

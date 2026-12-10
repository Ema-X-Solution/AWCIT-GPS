import { NormalizedPosition } from '@awcit/core';
import { isSaneRecord, sanitizeRecords, FUTURE_TOLERANCE_MS } from '../src/processing/record-guard';

const NOW = new Date('2026-12-09T20:00:00Z').getTime();

const rec = (over: Partial<NormalizedPosition> = {}): NormalizedPosition => ({
  timestamp: new Date(NOW - 60_000), latitude: 31.2, longitude: 29.9, altitude: 10, heading: 90,
  satellites: 8, speedKmh: 40, gpsValid: true, attributes: {}, ...over,
});

describe('record guard', () => {
  test('a normal record passes', () => {
    expect(isSaneRecord(rec(), NOW)).toBe(true);
  });

  test('a record dated in the future is rejected, because it would freeze the vehicle marker', () => {
    expect(isSaneRecord(rec({ timestamp: new Date(NOW + FUTURE_TOLERANCE_MS + 1000) }), NOW)).toBe(false);
    expect(isSaneRecord(rec({ timestamp: new Date(NOW + FUTURE_TOLERANCE_MS - 1000) }), NOW)).toBe(true);
  });

  test('an old buffered record is kept: it cannot move the marker, and it is real history', () => {
    expect(isSaneRecord(rec({ timestamp: new Date(NOW - 3 * 24 * 3600_000) }), NOW)).toBe(true);
    expect(isSaneRecord(rec({ timestamp: new Date(NOW - 400 * 24 * 3600_000) }), NOW)).toBe(true);
  });

  test('impossible coordinates and speeds are rejected', () => {
    expect(isSaneRecord(rec({ latitude: 91 }), NOW)).toBe(false);
    expect(isSaneRecord(rec({ longitude: -181 }), NOW)).toBe(false);
    expect(isSaneRecord(rec({ speedKmh: -1 }), NOW)).toBe(false);
    expect(isSaneRecord(rec({ speedKmh: 301 }), NOW)).toBe(false);
    expect(isSaneRecord(rec({ timestamp: new Date(Number.NaN) }), NOW)).toBe(false);
  });

  test('sanitizeRecords keeps the good ones and counts the rest', () => {
    const { kept, dropped } = sanitizeRecords([rec(), rec({ latitude: 200 }), rec({ speedKmh: 999 })], NOW);
    expect(kept).toHaveLength(1);
    expect(dropped).toBe(2);
  });
});

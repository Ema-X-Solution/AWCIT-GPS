import { NormalizedPosition } from '@awcit/core';
import { FUTURE_TOLERANCE_MS, futureTimeRejections, isSaneRecord, sanitizeRecords } from '../src/processing/record-guard';

/**
 * A device whose own clock is ahead of ours, counted apart from the other reasons a record is refused.
 *
 * The distinction matters because the two need different actions: a bad latitude is an antenna, a
 * clock in the future is the device's time settings. The count is what the ingest writes down for the
 * admin screen, and it must agree with the refusal itself - the same record may never be dropped as
 * "outside the allowed range" and not counted as a future rejection, or the screen would show
 * "connected, waiting for a fix" for a device that is being refused every second.
 */
const record = (offsetMs: number, overrides: Partial<NormalizedPosition> = {}): NormalizedPosition => ({
  timestamp: new Date(Date.parse('2026-12-18T05:00:00Z') + offsetMs),
  latitude: 31.2,
  longitude: 29.9,
  speedKmh: 0,
  gpsValid: true,
  ...overrides,
} as NormalizedPosition);

const NOW = Date.parse('2026-12-18T05:00:00Z');

describe('future-time rejections', () => {
  it('counts a record past the tolerance, and nothing else', () => {
    const records = [
      record(0),
      record(FUTURE_TOLERANCE_MS),
      record(FUTURE_TOLERANCE_MS + 1),
      record(2 * FUTURE_TOLERANCE_MS),
    ];
    expect(futureTimeRejections(records, NOW)).toBe(2);
    expect(sanitizeRecords(records, NOW).dropped).toBe(2);
  });

  it('never counts a record it kept, and never keeps one it counted', () => {
    const records = [record(0), record(60_000), record(FUTURE_TOLERANCE_MS + 60_000)];
    const { kept, dropped } = sanitizeRecords(records, NOW);
    expect(dropped).toBe(futureTimeRejections(records, NOW));
    expect(kept).toHaveLength(records.length - dropped);
    for (const r of kept) expect(isSaneRecord(r, NOW)).toBe(true);
  });

  it('does not count a bad position or speed as a clock problem', () => {
    const records = [
      record(0, { latitude: 120 } as Partial<NormalizedPosition>),
      record(0, { speedKmh: 900 } as Partial<NormalizedPosition>),
    ];
    expect(sanitizeRecords(records, NOW).dropped).toBe(2);
    expect(futureTimeRejections(records, NOW)).toBe(0);
  });
});

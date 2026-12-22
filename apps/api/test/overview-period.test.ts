import { bucketKey, overviewWindow, startOfDayInZone, zoneOffsetMs } from '../src/overview/overview.period';

describe('the summary windows', () => {
  it('knows how far a zone is from UTC', () => {
    expect(zoneOffsetMs(new Date('2026-12-22T12:00:00Z'), 'Asia/Riyadh')).toBe(3 * 3_600_000);
    expect(zoneOffsetMs(new Date('2026-12-22T12:00:00Z'), 'UTC')).toBe(0);
  });

  it('starts the day where the fleet is, not in UTC', () => {
    // 22:30 UTC on the 21st is already the 22nd in Riyadh.
    expect(startOfDayInZone(new Date('2026-12-21T22:30:00Z'), 'Asia/Riyadh').toISOString())
      .toBe('2026-12-21T21:00:00.000Z');
  });

  it('gives a day 24 hourly buckets ending at midnight', () => {
    const win = overviewWindow('day', new Date('2026-12-22T12:00:00Z'), 'UTC');
    expect(win.unit).toBe('hour');
    expect(win.buckets).toHaveLength(24);
    expect(win.buckets[0].start).toBe('2026-12-22T00:00:00.000Z');
    expect(win.to.toISOString()).toBe('2026-12-23T00:00:00.000Z');
  });

  it('gives a week seven days and a month thirty', () => {
    expect(overviewWindow('week', new Date('2026-12-22T12:00:00Z'), 'UTC').buckets).toHaveLength(7);
    expect(overviewWindow('month', new Date('2026-12-22T12:00:00Z'), 'UTC').buckets).toHaveLength(30);
  });

  it('keys a bucket the way the chart reads it', () => {
    const at = new Date('2026-12-22T09:00:00Z');
    expect(bucketKey(at, 'UTC', 'day')).toBe('2026-12-22');
    expect(bucketKey(at, 'UTC', 'hour')).toBe('2026-12-22T09');
    // Riyadh is three hours ahead: 23:00 UTC on the 21st is 02:00 on the 22nd there.
    expect(bucketKey(new Date('2026-12-21T23:00:00Z'), 'Asia/Riyadh', 'hour')).toBe('2026-12-22T02');
  });
});

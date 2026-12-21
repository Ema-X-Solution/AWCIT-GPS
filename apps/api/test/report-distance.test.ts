import { GeneralReading, generalDays, mergeDays } from '../src/reports/report-general';
import { tripVisits } from '../src/reports/report-trips';
import { TripRow } from '../src/reports/report-segments';
import { MAX_PLAUSIBLE_SPEED_KMH, isPlausiblePosition, odometerMetres, plausibleStepMetres } from '../src/reports/report-distance';

/**
 * The distance a report prints, on a device that is healthy and on a device that sends 0,0.
 *
 * AWCIT_1 reported a day as 6,133 km at an average of 6,349 km/h, because every reading without a
 * fix sat at 0,0 and the report measured the leg to the Gulf of Guinea and back. Its own odometer
 * counted 582.92 km for that day. These are the numbers the two cases must produce.
 *
 * No database here: the arithmetic is the part that was wrong, so it is tested where it lives.
 */

const TZ = 'Africa/Cairo';
const device = [{ id: 'v1', name: 'AWCIT_1' }];

const reading = (ts: string, lat: number, lon: number, speedKmh: number | null, odometer: number | null = null): GeneralReading =>
  ({ vehicleId: 'v1', ts: new Date(ts), lat, lon, speedKmh, odometer, ignition: null });

/** One degree of latitude, which is the same number of metres at every longitude. */
const DEGREE_M = (Math.PI / 180) * 6371000;

describe('a reading that is not a position', () => {
  it('refuses the origin, out-of-range degrees and anything that is not a number', () => {
    expect(isPlausiblePosition(0, 0)).toBe(false);
    expect(isPlausiblePosition(26.28, 50.19)).toBe(true);
    expect(isPlausiblePosition(91, 50)).toBe(false);
    expect(isPlausiblePosition(26, 181)).toBe(false);
    expect(isPlausiblePosition(Number.NaN, 50)).toBe(false);
  });

  it('counts no distance for a step no vehicle could have made', () => {
    // 111 km in one minute is 6,671 km/h.
    expect(plausibleStepMetres(DEGREE_M, 60)).toBe(0);
    // The same step over an hour is 111 km/h, which is a drive.
    expect(plausibleStepMetres(DEGREE_M, 3600)).toBe(DEGREE_M);
    expect(plausibleStepMetres(DEGREE_M, 0)).toBe(0);
    // A step at the ceiling is still a step; the rule is "faster than any vehicle", not "fast".
    const atCeiling = (MAX_PLAUSIBLE_SPEED_KMH / 3.6) * 60;
    expect(plausibleStepMetres(atCeiling, 60)).toBe(atCeiling);
  });

  it('believes an odometer that moved forward, and not one that went backwards', () => {
    expect(odometerMetres(100, 682.92)).toBeCloseTo(582920, 0);
    expect(odometerMetres(700, 682.92)).toBeNull();
    expect(odometerMetres(null, 682.92)).toBeNull();
  });
});

describe('the healthy device', () => {
  it('measures the day from the readings it sent, when it sends no odometer', () => {
    const days = generalDays([
      reading('2026-12-01T06:00:00Z', 26.0, 50.0, 60),
      reading('2026-12-01T06:10:00Z', 26.01, 50.0, 60),
      reading('2026-12-01T06:20:00Z', 26.02, 50.0, 60),
    ], { tz: TZ, devices: device });

    expect(days).toHaveLength(1);
    // Two steps of one hundredth of a degree each.
    expect(days[0].metres).toBeCloseTo(2 * DEGREE_M * 0.01, 0);
    // Two intervals of ten minutes each count as moving time: 1,200 seconds, and 2.22 km over them
    // is 6.67 km/h.
    expect(days[0].movingSeconds).toBe(1200);
    expect(days[0].avgSpeed).toBeCloseTo((2 * DEGREE_M * 0.01 / 1200) * 3.6, 3);
    expect(days[0].odometer).toBeNull();
  });

  it('takes the distance and the average from the odometer when the device sends one', () => {
    const days = generalDays([
      reading('2026-12-01T06:00:00Z', 26.0, 50.0, 60, 1000.0),
      reading('2026-12-01T06:10:00Z', 26.01, 50.0, 60, 1002.5),
      reading('2026-12-01T06:20:00Z', 26.02, 50.0, 60, 1005.0),
    ], { tz: TZ, devices: device });

    // The readings say 2.22 km; the vehicle counted 5.00 km, and the vehicle is the one that knows.
    expect(days[0].metres).toBeCloseTo(5000, 6);
    expect(days[0].odometerStart).toBe(1000.0);
    expect(days[0].odometer).toBe(1005.0);
    // 5 km over 1,200 seconds of moving time is 15 km/h.
    expect(days[0].avgSpeed).toBeCloseTo(15, 6);
  });
});

describe('the device that sends 0,0', () => {
  it('drops the reading without a fix instead of measuring the leg to the origin', () => {
    const days = generalDays([
      reading('2026-12-01T06:00:00Z', 26.0, 50.0, 60),
      reading('2026-12-01T06:05:00Z', 0, 0, 0),
      reading('2026-12-01T06:10:00Z', 26.01, 50.0, 60),
    ], { tz: TZ, devices: device });

    // One hundredth of a degree, not the 5,700 km to 0,0 and the 5,700 km back.
    expect(days[0].metres).toBeCloseTo(DEGREE_M * 0.01, 0);
    // The reading that was dropped does not name the day's start either.
    expect(days[0].startLat).toBe(26.0);
    expect(days[0].endLat).toBe(26.01);
    // Ten minutes of trace, one step of it measured: 1.11 km in 600 s.
    expect(days[0].avgSpeed).toBeCloseTo((DEGREE_M * 0.01 / 600) * 3.6, 3);
    expect(days[0].avgSpeed).toBeLessThan(10);
  });

  it('prints the odometer of the day when the device sends one, whatever the positions did', () => {
    // AWCIT_1's shape: a day of readings that include 0,0, and an odometer that counted 582.92 km.
    const days = generalDays([
      reading('2026-12-01T06:00:00Z', 26.0, 50.0, 60, 1200.0),
      reading('2026-12-01T06:05:00Z', 0, 0, 0, 1200.0),
      reading('2026-12-01T06:10:00Z', 26.01, 50.0, 60, 1210.0),
      reading('2026-12-01T06:15:00Z', 0, 0, 0, 1210.0),
      reading('2026-12-01T06:20:00Z', 26.02, 50.0, 60, 1782.92),
    ], { tz: TZ, devices: device });

    expect(days[0].metres).toBeCloseTo(582920, 3);
    // 582.92 km over the 1,200 seconds the trace was moving: 1,748 km/h would be the old reading of
    // this day if the distance were the positions'; the odometer keeps it a drive.
    expect(days[0].avgSpeed).toBeCloseTo((582920 / 1200) * 3.6, 3);
  });

  it('reads a full AWCIT_1 day as the odometer counted it, not as the origin drew it', () => {
    // 06:00 to 14:00, a reading every ten minutes, every fifth one at 0,0: nine readings without a
    // fix in a day that drove 582.92 km. Before this, the day measured 110,034.7 km and averaged
    // 16,928 km/h, because each of those nine readings drew a leg to 0,0 and back.
    const day: GeneralReading[] = [];
    for (let i = 0; i < 49; i++) {
      const ts = new Date(Date.UTC(2026, 11, 1, 4, 0) + i * 10 * 60 * 1000).toISOString();
      const odo = 1200 + ((1782.92 - 1200) * i) / 48;
      day.push(i > 0 && i % 5 === 0 ? reading(ts, 0, 0, 0, odo) : reading(ts, 26.28 + 0.001 * i, 50.19, 60, odo));
    }
    const [d] = generalDays(day, { tz: TZ, devices: device });

    expect(d.metres).toBeCloseTo(582920, 3);
    // Eight hours of moving time, and 582.92 km over it.
    expect(d.movingSeconds).toBe(8 * 3600);
    expect(d.avgSpeed).toBeCloseTo(72.9, 1);
  });

  it('carries the period odometer through the merged row the summary prints', () => {
    const days = generalDays([
      reading('2026-12-01T06:00:00Z', 26.0, 50.0, 60, 1200.0),
      reading('2026-12-01T06:10:00Z', 0, 0, 0, 1200.0),
      reading('2026-12-01T06:20:00Z', 26.02, 50.0, 60, 1300.0),
      // The next day, in the same period.
      reading('2026-12-02T06:00:00Z', 26.02, 50.0, 60, 1300.0),
      reading('2026-12-02T06:10:00Z', 0, 0, 0, 1300.0),
      reading('2026-12-02T06:20:00Z', 26.04, 50.0, 60, 1782.92),
    ], { tz: TZ, devices: device });

    expect(days).toHaveLength(2);
    const [row] = mergeDays(days);
    // The two days' counters read 1,200.00 and 1,782.92, so the period is 582.92 km.
    expect(row.metres).toBeCloseTo(582920, 3);
    expect(row.odometerStart).toBe(1200.0);
    expect(row.odometer).toBe(1782.92);
  });
});

describe('the trip sheets', () => {
  const trip = (extra: Partial<TripRow> = {}): TripRow => ({
    vehicleId: 'v1',
    startedAt: new Date('2026-12-01T06:00:00Z'),
    endedAt: new Date('2026-12-01T07:00:00Z'),
    closedAt: new Date('2026-12-01T07:00:00Z'),
    distanceM: 6133000,
    maxSpeedKmh: 90,
    startLat: 26.0,
    startLon: 50.0,
    endLat: 26.05,
    endLon: 50.0,
    nextStart: null,
    ...extra,
  });

  it('replaces a trip sum polluted by 0,0 readings with the odometer at its two ends', () => {
    const [visit] = tripVisits([trip()], {
      devices: device,
      odoAt: (_v, at) => (at.getTime() === new Date('2026-12-01T06:00:00Z').getTime() ? 1200.0 : 1782.92),
    });
    expect(visit.distanceM).toBeCloseTo(582920, 3);
    // An hour for 582.92 km is 582.92 km/h, which is still wrong, and the sheet prints what the
    // odometer and the clock say rather than inventing a third number.
    expect(visit.avgSpeedKmh).toBeCloseTo(582.92, 3);
    expect(visit.odoStart).toBe(1200.0);
    expect(visit.odoEnd).toBe(1782.92);
  });

  it('keeps the trip sum for a device that sends no odometer', () => {
    const [visit] = tripVisits([trip({ distanceM: 5000 })], { devices: device, odoAt: () => null });
    expect(visit.distanceM).toBe(5000);
    expect(visit.odoStart).toBeNull();
  });
});

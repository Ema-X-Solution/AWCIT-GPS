import { RagReading, harshCounts, ragLegend, ragScores, ragTable } from '../src/reports/report-rag';

/**
 * The driving score: the four rates and what their own formula leaves of a hundred.
 *
 * The counts are read from the readings rather than from device events, so the tests pin both the
 * arithmetic of the score and the scan that finds a harsh moment, including the two things that would
 * turn a quiet day into a bad one: a gap between readings is not an acceleration, and a slow turn in a
 * yard is not a harsh corner.
 */

const at = (seconds: number) => new Date(new Date('2026-12-21T08:00:00+03:00').getTime() + seconds * 1000);
const reading = (seconds: number, speedKmh: number, heading = 90): RagReading => ({
  vehicleId: 'v1', ts: at(seconds), speedKmh, heading, lat: 26.28, lon: 50.19,
});

describe('the score their sheet defines', () => {
  it('turns counts into rates per hundred kilometres and subtracts them from a hundred', () => {
    const score = ragScores({ device: 'ALBASET 1027', distanceM: 20000, overspeed: 2, harsh: { accel: 1, brake: 3, turn: 4 } });
    // 20 km, so a count is five times its rate.
    expect(score.speed).toBeCloseTo(10, 5);
    expect(score.accel).toBeCloseTo(5, 5);
    expect(score.brake).toBeCloseTo(15, 5);
    expect(score.turn).toBeCloseTo(20, 5);
    expect(score.driving).toBeCloseTo(50, 5);
  });

  it('gives no rate at all to a period with no distance rather than dividing by zero', () => {
    const score = ragScores({ device: 'ALBASET 1027', distanceM: 0, overspeed: 3, harsh: { accel: 1, brake: 1, turn: 1 } });
    expect(score.speed).toBe(0);
    expect(score.driving).toBe(100);
  });
});

describe('the harsh moments in the readings', () => {
  it('counts a hard acceleration and a hard stop once each, not once per reading', () => {
    const counts = harshCounts([
      reading(0, 20), reading(5, 70), reading(10, 75), reading(15, 75),
      reading(20, 75), reading(25, 20), reading(30, 15),
    ]);
    expect(counts.accel).toBe(1);
    expect(counts.brake).toBe(1);
  });

  it('leaves a gentle drive alone', () => {
    const counts = harshCounts([reading(0, 40), reading(10, 45), reading(20, 50), reading(30, 48)]);
    expect(counts).toEqual({ accel: 0, brake: 0, turn: 0 });
  });

  it('counts a corner only when the vehicle is moving fast enough to be on a road', () => {
    expect(harshCounts([reading(0, 60, 90), reading(5, 60, 140)]).turn).toBe(1);
    expect(harshCounts([reading(0, 5, 90), reading(5, 5, 140)]).turn).toBe(0);
  });

  it('does not read a jump across a gap in the readings as a hard acceleration', () => {
    // Twenty minutes apart: whatever happened in between, these two readings do not measure it.
    const counts = harshCounts([reading(0, 10), reading(20 * 60, 90)]);
    expect(counts.accel).toBe(0);
  });
});

describe('the sheet itself', () => {
  const table = ragTable([{ device: 'ALBASET 1027', zone: 'AWCIT-TEST-ZONE-1027', distanceM: 14270, overspeed: 4, harsh: { accel: 2, brake: 6, turn: 2 } }], { lang: 'ar', withZone: true });

  it('names the columns their sheet names, with the zone when it is a zone sheet', () => {
    expect(table.columns.map((c) => c.ar)).toEqual([
      'جهاز', 'حدود جغرافية', 'نتيجة القيادة', 'مسافة السرعة الزائدة', 'عدد السرعة الزائدة', 'نتيجة السرعة',
      'عداد السرعة القاسية', 'نتيجة السرعة القاسية', 'عداد الفرامل', 'نتيجة الفرامل القاسية', 'عداد تحول قاسي', 'درجة تحول قاسية',
    ]);
  });

  it('prints the score beside the counts that made it', () => {
    expect(table.rows[0][0]).toBe('ALBASET 1027');
    expect(table.rows[0][1]).toBe('AWCIT-TEST-ZONE-1027');
    expect(table.rows[0][2]).toBe('1.89');
    expect(table.rows[0][5]).toBe('28.03');
  });

  it('prints their formulas under the table, with their own letters', () => {
    const legend = ragLegend({ lang: 'ar' });
    expect(legend).toHaveLength(10);
    expect(legend[9].value).toBe('R = 100 - AS - BS - TS - OS');
  });
});

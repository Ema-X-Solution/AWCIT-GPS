import { SensorReading, fuelEvents, sensorSeries, sensorSummary } from '../src/reports/report-sensors';
import { chartGeometry } from '../src/reports/report-chart';

/**
 * The fuel and temperature readings: what counts as a refill, what counts as a loss, and what the
 * period says about the trace.
 *
 * Their own refill and theft files are not in the set, so the thresholds are the judgement these
 * tests pin: a litre up is a refill, five litres down is a loss, and a wobble in between is neither.
 */

const at = (minutes: number) => new Date(new Date('2026-12-21T00:00:00+03:00').getTime() + minutes * 60 * 1000);

const readings: SensorReading[] = [
  { vehicleId: 'v1', ts: at(0), value: 180 },
  { vehicleId: 'v1', ts: at(60), value: 150 },   // a 30 L fall: a loss
  { vehicleId: 'v1', ts: at(120), value: 150.4 }, // a 0.4 L rise: a wobble, not a refill
  { vehicleId: 'v1', ts: at(180), value: 168 },  // an 17.6 L rise: a refill
  { vehicleId: 'v1', ts: at(240), value: 165 },  // a 3 L fall: a slope, not a loss
];

describe('the readings a sensor report draws', () => {
  it('keeps one device and puts its readings in the order they arrived', () => {
    const series = sensorSeries([...readings].reverse(), { vehicleId: 'v1', title: { ar: 'مستوى الوقود', en: 'Fuel level' }, unit: 'L' });
    expect(series.points).toHaveLength(5);
    expect(series.points[0].value).toBe(180);
    expect(series.points[4].value).toBe(165);
  });

  it('draws the line inside the box, from the first reading to the last', () => {
    const series = sensorSeries(readings, { vehicleId: 'v1', title: { ar: 'مستوى الوقود', en: 'Fuel level' }, unit: 'L' });
    const geometry = chartGeometry(series, { width: 600, height: 200 }, { tz: 'Asia/Riyadh', lang: 'ar' });
    expect(geometry).not.toBeNull();
    expect(geometry!.line[0].x).toBe(0);
    expect(geometry!.line[geometry!.line.length - 1].x).toBe(600);
    // The highest reading sits above the lowest one on the page, so y grows downwards.
    expect(geometry!.line[0].y).toBeLessThan(geometry!.line[1].y);
  });

  it('has no geometry at all for a device that sent nothing', () => {
    const empty = sensorSeries([], { vehicleId: 'v1', title: { ar: 'مستوى الوقود', en: 'Fuel level' }, unit: 'L' });
    expect(chartGeometry(empty, { width: 600, height: 200 }, { tz: 'Asia/Riyadh', lang: 'ar' })).toBeNull();
  });
});

describe('refills and losses', () => {
  it('takes a rise of a litre or more as a refill', () => {
    const up = fuelEvents(readings, 'up');
    expect(up).toHaveLength(1);
    expect(up[0].before).toBe(150.4);
    expect(up[0].after).toBe(168);
    expect(up[0].litres).toBeCloseTo(17.6, 5);
  });

  it('takes a fall of five litres or more as a loss, and leaves a slope alone', () => {
    const down = fuelEvents(readings, 'down');
    expect(down).toHaveLength(1);
    expect(down[0].litres).toBeCloseTo(30, 5);
  });
});

describe('what the period says about the trace', () => {
  it('prints the two ends, the extremes and the count', () => {
    const items = sensorSummary(readings, { lang: 'ar', unit: 'L' });
    const value = (ar: string) => items.find((i) => i.ar === ar)?.value;
    expect(value('القراءة الأولى')).toBe('180.0 L');
    expect(value('القراءة الأخيرة')).toBe('165.0 L');
    expect(value('أدنى قراءة')).toBe('150.0 L');
    expect(value('أعلى قراءة')).toBe('180.0 L');
    expect(value('عدد القراءات')).toBe('5');
  });

  it('says nothing at all when there is nothing to summarise', () => {
    expect(sensorSummary([], { lang: 'ar', unit: 'L' })).toEqual([]);
  });
});

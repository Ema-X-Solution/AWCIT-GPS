import { dailySummary, stopMinutesByDay, stopsFor, toCsv, ReportTrip } from '../src/lib/reports';

const trip = (start: string, end: string | null, extra: Partial<ReportTrip> = {}): ReportTrip => ({
  vehicleId: 'v1', startedAt: start, endedAt: end, lastMovingAt: end, startLat: 1, startLon: 2, endLat: 3, endLon: 4, distanceM: 1000, maxSpeedKmh: 50, ...extra,
});

describe('reports', () => {
  const trips = [
    trip('2026-12-01T10:00:00Z', '2026-12-01T10:30:00Z'),
    trip('2026-12-01T11:00:00Z', '2026-12-01T11:20:00Z', { distanceM: 2500, maxSpeedKmh: 80 }),
  ];

  test('a stop is the gap between two trips, located where the first one ended', () => {
    const stops = stopsFor(trips, new Date('2026-12-01T11:20:00Z').getTime());
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({ minutes: 30, lat: 3, lon: 4, endedAt: '2026-12-01T11:00:00Z' });
  });

  test('the last finished trip leaves an open stop until now; a running trip leaves none', () => {
    const now = new Date('2026-12-01T12:20:00Z').getTime();
    const stops = stopsFor(trips, now);
    expect(stops.map((s) => s.minutes)).toEqual([30, 60]);
    expect(stops[1].endedAt).toBeNull();
    expect(stopsFor([trip('2026-12-01T10:00:00Z', null)], now)).toEqual([]);
  });

  test('daily summary adds up trips, distance, max speed, drive and stop minutes', () => {
    const stops = stopsFor(trips, new Date('2026-12-01T11:20:00Z').getTime());
    const [day] = dailySummary(trips, stops);
    expect(day).toMatchObject({ trips: 2, distanceM: 3500, maxSpeedKmh: 80, driveMinutes: 50, stopMinutes: 30 });
  });

  test('the last stop is cut at the end of the reported range, not at the moment it is opened', () => {
    const until = new Date('2026-12-01T12:00:00Z').getTime();
    const now = new Date('2026-12-09T00:00:00Z').getTime(); // the report is opened a week later
    const stops = stopsFor(trips, now, until);
    expect(stops[1].minutes).toBe(40); // 11:20 -> 12:00, not a week of standing still
    expect(stops[1].endedAt).toBe('2026-12-01T12:00:00.000Z');
  });

  test('a stop that runs over midnight is split between the two days', () => {
    const long = [
      trip('2026-12-01T08:00:00Z', '2026-12-01T10:30:00Z'),
      trip('2026-12-03T10:30:00Z', '2026-12-03T11:00:00Z'),
    ];
    const stops = stopsFor(long, new Date('2026-12-03T11:00:00Z').getTime());
    const byDay = stopMinutesByDay(stops[0].startedAt, stops[0].endedAt);
    expect([...byDay.values()].reduce((a, b) => a + b, 0)).toBe(2880);
    expect(byDay.size).toBe(3); // the rest of the 1st, all of the 2nd, the morning of the 3rd
    expect(Math.max(...byDay.values())).toBeLessThanOrEqual(1440);
    // The summary follows the split, so no single day shows 2880 minutes of standing still.
    const days = dailySummary(long, stops);
    expect(Math.max(...days.map((d) => d.stopMinutes))).toBeLessThanOrEqual(1440);
  });

  test('a cell that starts like a formula is neutralised, so Excel does not run it', () => {
    const csv = toCsv(['name'], [['=HYPERLINK("http://x")'], ['-2+3'], ['safe']]);
    expect(csv).toContain(`'=HYPERLINK`);
    expect(csv).toContain(`'-2+3`);
    expect(csv).toContain('\r\nsafe');
  });

  test('csv quotes commas and quotes, starts with a BOM for Excel', () => {
    const csv = toCsv(['a', 'b'], [['x,y', 'say "hi"'], [1, 2]]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"x,y","say ""hi"""');
    expect(csv.endsWith('\r\n')).toBe(true);
  });
});

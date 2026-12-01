import { dailySummary, stopsFor, toCsv, ReportTrip } from '../src/lib/reports';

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

  test('csv quotes commas and quotes, starts with a BOM for Excel', () => {
    const csv = toCsv(['a', 'b'], [['x,y', 'say "hi"'], [1, 2]]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"x,y","say ""hi"""');
    expect(csv.endsWith('\r\n')).toBe(true);
  });
});

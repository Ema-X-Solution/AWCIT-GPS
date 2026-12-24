import { segmentsFor, idleSecondsIn, totals, TripRow } from '../src/reports/report-segments';

/**
 * The movement and stop segments the reports are built from: what a trip is, where a stop begins,
 * and where both are cut at the report's own period. No database: the rows are handed in.
 */
const at = (iso: string) => new Date(iso);

const trip = (over: Partial<TripRow> = {}): TripRow => ({
  vehicleId: 'v1',
  startedAt: at('2026-12-21T05:00:00Z'),
  endedAt: at('2026-12-21T06:00:00Z'),
  closedAt: at('2026-12-21T06:00:00Z'),
  distanceM: 10_000,
  maxSpeedKmh: 90,
  startLat: 26.28, startLon: 50.19, endLat: 26.37, endLon: 50.24,
  nextStart: null,
  ...over,
});

describe('report segments', () => {
  const from = at('2026-12-21T00:00:00Z');
  const to = at('2026-12-22T00:00:00Z');

  it('turns two trips into moving and stopped segments, newest first', () => {
    const second = trip({ startedAt: at('2026-12-21T12:00:00Z'), endedAt: at('2026-12-21T13:00:00Z'), closedAt: at('2026-12-21T13:00:00Z') });
    const first = trip({ nextStart: second.startedAt });
    const segments = segmentsFor([first, second], from, to);
    // The last entry is the stop before the first trip: the vehicle stood from the start of the period
    // until it left, and the reference prints that stop at the head of its movement sheets.
    expect(segments.map((s) => s.kind)).toEqual(['stopped', 'moving', 'stopped', 'moving', 'stopped']);
    expect(segments[4].start.toISOString()).toBe(from.toISOString());
    expect(segments[4].end.toISOString()).toBe(first.startedAt.toISOString());
    // The last stop ends at the end of the period, not at the moment the file was made.
    expect(segments[0].end.toISOString()).toBe(to.toISOString());
    expect(segments[0].open).toBe(true);
  });

  it('cuts a trip that starts before the period at the period start', () => {
    const early = trip({ startedAt: at('2026-12-20T22:00:00Z') });
    const segments = segmentsFor([early], from, to);
    const moving = segments.find((s) => s.kind === 'moving');
    expect(moving?.start.toISOString()).toBe(from.toISOString());
  });

  it('gives a trip that never closed no stop after it', () => {
    const running = trip({ endedAt: null, closedAt: null, lastMovingAt: null } as Partial<TripRow>);
    const segments = segmentsFor([running], from, to);
    // The only stop is the one before the trip began: an open trip is still moving at the end of the
    // period, so nothing can follow it.
    const stopped = segments.filter((s) => s.kind === 'stopped');
    expect(stopped).toHaveLength(1);
    expect(stopped[0].end.toISOString()).toBe(running.startedAt.toISOString());
  });

  it('counts only the idle time that falls inside a segment', () => {
    const segment = { vehicleId: 'v1', start: at('2026-12-21T10:00:00Z'), end: at('2026-12-21T11:00:00Z') };
    const idle = [
      { vehicleId: 'v1', start: at('2026-12-21T09:30:00Z'), end: at('2026-12-21T10:15:00Z') },
      { vehicleId: 'v1', start: at('2026-12-21T10:45:00Z'), end: at('2026-12-21T11:30:00Z') },
      { vehicleId: 'v2', start: at('2026-12-21T10:00:00Z'), end: at('2026-12-21T11:00:00Z') },
    ];
    expect(idleSecondsIn(segment, idle)).toBe(30 * 60);
  });

  it('totals distance and the two speeds over the moving segments only', () => {
    const segments = segmentsFor([trip()], from, to);
    const sum = totals(segments);
    expect(sum.distanceM).toBe(10_000);
    expect(Math.round(sum.maxSpeedKmh)).toBe(90);
    expect(Math.round(sum.avgSpeedKmh)).toBe(10);
  });
});

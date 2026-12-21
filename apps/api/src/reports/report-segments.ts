/**
 * Trips and the stops between them, as the movement/stop and stop reports need them.
 *
 * A trip is what the ingest worker recorded; a stop is the gap between the end of one trip and the
 * start of the next. Both are cut at the report's own period, so a report for one day never counts a
 * stop that ran into the next one, and the last stop ends at the period's end rather than at the
 * moment the file was generated. Pure functions: the database work is next door.
 */

export interface TripRow {
  vehicleId: string;
  startedAt: Date;
  /** When the vehicle last moved, which is when a trip that never closed ends. */
  endedAt: Date | null;
  /** Set only when the trip is closed; a trip still running has no stop after it. */
  closedAt: Date | null;
  distanceM: number;
  maxSpeedKmh: number;
  startLat: number;
  startLon: number;
  endLat: number | null;
  endLon: number | null;
  nextStart: Date | null;
}

export interface Segment {
  vehicleId: string;
  kind: 'moving' | 'stopped';
  start: Date;
  end: Date;
  distanceM: number;
  maxSpeedKmh: number;
  /** Where the vehicle stood, for a stop; where it started, for a movement. */
  lat: number | null;
  lon: number | null;
  /** True when the stop is still open at the end of the period. */
  open: boolean;
}

const MIN_STOP_SECONDS = 60;

const clip = (d: Date, from: Date, to: Date): Date => (d < from ? from : d > to ? to : d);

/** The movement and stop segments of a period, newest first, per vehicle. */
export function segmentsFor(trips: TripRow[], from: Date, to: Date): Segment[] {
  const byVehicle = new Map<string, TripRow[]>();
  for (const t of trips) byVehicle.set(t.vehicleId, [...(byVehicle.get(t.vehicleId) ?? []), t]);

  const out: Segment[] = [];
  for (const [vehicleId, list] of byVehicle) {
    const sorted = [...list].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
    sorted.forEach((trip, i) => {
      const movingEnd = clip(trip.endedAt ?? trip.nextStart ?? to, from, to);
      const movingStart = clip(trip.startedAt, from, to);
      if (movingEnd > movingStart) {
        out.push({
          vehicleId, kind: 'moving', start: movingStart, end: movingEnd,
          distanceM: trip.distanceM, maxSpeedKmh: trip.maxSpeedKmh,
          lat: trip.startLat, lon: trip.startLon, open: false,
        });
      }

      // A stop needs a closed trip before it: an open trip is still moving.
      if (trip.closedAt === null) return;
      const stopStart = clip(trip.endedAt ?? trip.startedAt, from, to);
      const stopEnd = clip(trip.nextStart ?? to, from, to);
      if (stopEnd.getTime() - stopStart.getTime() < MIN_STOP_SECONDS * 1000) return;
      out.push({
        vehicleId, kind: 'stopped', start: stopStart, end: stopEnd,
        distanceM: 0, maxSpeedKmh: 0,
        lat: trip.endLat ?? trip.startLat, lon: trip.endLon ?? trip.startLon,
        open: !trip.nextStart && i === sorted.length - 1,
      });
    });
  }
  return out.sort((a, b) => b.start.getTime() - a.start.getTime() || a.vehicleId.localeCompare(b.vehicleId));
}

export interface IdleInterval { vehicleId: string; start: Date; end: Date }

/** Seconds of engine-on standing still inside one segment, from the idle intervals that overlap it. */
export function idleSecondsIn(segment: { vehicleId: string; start: Date; end: Date }, idle: IdleInterval[]): number {
  let seconds = 0;
  for (const interval of idle) {
    if (interval.vehicleId !== segment.vehicleId) continue;
    const start = Math.max(interval.start.getTime(), segment.start.getTime());
    const end = Math.min(interval.end.getTime(), segment.end.getTime());
    if (end > start) seconds += (end - start) / 1000;
  }
  return seconds;
}

/** Moving time, stopped time, distance and the two speeds over a set of segments. */
export function totals(segments: Segment[]): { movingSeconds: number; stoppedSeconds: number; distanceM: number; maxSpeedKmh: number; avgSpeedKmh: number } {
  let movingSeconds = 0;
  let stoppedSeconds = 0;
  let distanceM = 0;
  let maxSpeedKmh = 0;
  for (const s of segments) {
    const seconds = (s.end.getTime() - s.start.getTime()) / 1000;
    if (s.kind === 'moving') {
      movingSeconds += seconds;
      distanceM += s.distanceM;
      maxSpeedKmh = Math.max(maxSpeedKmh, s.maxSpeedKmh);
    } else {
      stoppedSeconds += seconds;
    }
  }
  const avgSpeedKmh = movingSeconds > 0 ? distanceM / 1000 / (movingSeconds / 3600) : 0;
  return { movingSeconds, stoppedSeconds, distanceM, maxSpeedKmh, avgSpeedKmh };
}

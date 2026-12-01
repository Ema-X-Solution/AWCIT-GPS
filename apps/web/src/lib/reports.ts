// Report helpers built from trips: stops are the gaps between trips, the daily summary groups both by day.
// Pure functions (no browser or app imports) so they can be unit tested.

export interface ReportTrip {
  vehicleId: string; startedAt: string; endedAt: string | null; lastMovingAt: string | null;
  startLat: number; startLon: number; endLat: number | null; endLon: number | null; distanceM: number; maxSpeedKmh: number;
}
export interface Stop { vehicleId: string; startedAt: string; endedAt: string | null; lat: number; lon: number; minutes: number }
export interface DaySummary { vehicleId: string; day: string; trips: number; distanceM: number; maxSpeedKmh: number; driveMinutes: number; stopMinutes: number }

const MIN = 60_000;
const tripEnd = (t: ReportTrip): string | null => t.endedAt ?? t.lastMovingAt;
export const dayKey = (iso: string): string => new Date(iso).toLocaleDateString('sv-SE'); // YYYY-MM-DD, local time

export function tripMinutes(t: ReportTrip): number {
  const end = tripEnd(t);
  return end ? Math.max(1, Math.round((new Date(end).getTime() - new Date(t.startedAt).getTime()) / MIN)) : 0;
}

/** Stops of one vehicle: the time between the end of a trip and the start of the next (or `now` for the last one). */
export function stopsFor(trips: ReportTrip[], now: number = Date.now()): Stop[] {
  const sorted = [...trips].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const stops: Stop[] = [];
  sorted.forEach((trip, i) => {
    const end = tripEnd(trip);
    if (!end || (trip.endedAt === null)) return; // a trip still running has no stop after it
    const next = sorted[i + 1];
    const until = next ? new Date(next.startedAt).getTime() : now;
    const minutes = Math.round((until - new Date(end).getTime()) / MIN);
    if (minutes < 1) return;
    stops.push({
      vehicleId: trip.vehicleId, startedAt: end, endedAt: next ? next.startedAt : null,
      lat: trip.endLat ?? trip.startLat, lon: trip.endLon ?? trip.startLon, minutes,
    });
  });
  return stops;
}

/** One row per vehicle and day, newest day first. */
export function dailySummary(trips: ReportTrip[], stops: Stop[]): DaySummary[] {
  const rows = new Map<string, DaySummary>();
  const row = (vehicleId: string, day: string): DaySummary => {
    const key = `${vehicleId}|${day}`;
    let r = rows.get(key);
    if (!r) { r = { vehicleId, day, trips: 0, distanceM: 0, maxSpeedKmh: 0, driveMinutes: 0, stopMinutes: 0 }; rows.set(key, r); }
    return r;
  };
  for (const t of trips) {
    const r = row(t.vehicleId, dayKey(t.startedAt));
    r.trips += 1; r.distanceM += t.distanceM; r.driveMinutes += tripMinutes(t); r.maxSpeedKmh = Math.max(r.maxSpeedKmh, t.maxSpeedKmh);
  }
  for (const s of stops) row(s.vehicleId, dayKey(s.startedAt)).stopMinutes += s.minutes;
  return [...rows.values()].sort((a, b) => b.day.localeCompare(a.day) || a.vehicleId.localeCompare(b.vehicleId));
}

const cell = (v: string | number): string => {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV text that Excel opens with Arabic intact (UTF-8 byte order mark first). */
export function toCsv(headers: string[], rows: (string | number)[][]): string {
  return '\uFEFF' + [headers, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

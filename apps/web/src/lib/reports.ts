// Report helpers built from trips: stops are the gaps between trips, the daily summary groups both by day.
// Pure functions (no browser or app imports) so they can be unit tested. The one import is
// `time-zone`, which is pure too: Intl with an explicit zone, no state and no DOM.
import { fromZone, zoneDayKey, zoneParts } from './time-zone';

export interface ReportTrip {
  vehicleId: string; startedAt: string; endedAt: string | null; lastMovingAt: string | null;
  startLat: number; startLon: number; endLat: number | null; endLon: number | null; distanceM: number; maxSpeedKmh: number;
}
export interface Stop { vehicleId: string; startedAt: string; endedAt: string | null; lat: number; lon: number; minutes: number }
export interface DaySummary { vehicleId: string; day: string; trips: number; distanceM: number; maxSpeedKmh: number; driveMinutes: number; stopMinutes: number }

const MIN = 60_000;
const tripEnd = (t: ReportTrip): string | null => t.endedAt ?? t.lastMovingAt;
export const dayKey = (iso: string): string => zoneDayKey(new Date(iso)); // YYYY-MM-DD on the platform's calendar

export function tripMinutes(t: ReportTrip): number {
  const end = tripEnd(t);
  return end ? Math.max(1, Math.round((new Date(end).getTime() - new Date(t.startedAt).getTime()) / MIN)) : 0;
}

/**
 * Stops of one vehicle: the time between the end of a trip and the start of the next (or `now` for
 * the last one). `until` is the end of the reported range: the last stop is cut there instead of
 * running on to the moment the report was opened, which used to count weeks of standing still in a
 * report for a single past day.
 */
export function stopsFor(trips: ReportTrip[], now: number = Date.now(), until?: number): Stop[] {
  const sorted = [...trips].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const stops: Stop[] = [];
  sorted.forEach((trip, i) => {
    const end = tripEnd(trip);
    if (!end || (trip.endedAt === null)) return; // a trip still running has no stop after it
    const next = sorted[i + 1];
    const openUntil = next ? new Date(next.startedAt).getTime() : now;
    const stopUntil = until === undefined ? openUntil : Math.min(openUntil, until);
    const minutes = Math.round((stopUntil - new Date(end).getTime()) / MIN);
    if (minutes < 1) return;
    // A stop with no trip after it is "still open" only while the range is still running.
    const stillOpen = !next && (until === undefined || now < until);
    stops.push({
      vehicleId: trip.vehicleId, startedAt: end,
      endedAt: next ? next.startedAt : (stillOpen ? null : new Date(stopUntil).toISOString()),
      lat: trip.endLat ?? trip.startLat, lon: trip.endLon ?? trip.startLon, minutes,
    });
  });
  return stops;
}

/** The next local midnight after an instant, as a timestamp. */
function nextMidnight(ts: number): number {
  const p = zoneParts(new Date(ts));
  return fromZone(p.year, p.month, p.day + 1, 0, 0).getTime();
}

/**
 * Minutes of one stop in each local day it touches. A 48-hour stop is 1440 minutes on each of two
 * days, not 2880 minutes on the day it began.
 */
export function stopMinutesByDay(startIso: string, endIso: string | null, now: number = Date.now()): Map<string, number> {
  const start = new Date(startIso).getTime();
  const end = endIso ? new Date(endIso).getTime() : now;
  const byDay = new Map<string, number>();
  if (!(end > start)) return byDay;
  let cursor = start;
  while (cursor < end) {
    const day = dayKey(new Date(cursor).toISOString());
    const sliceEnd = Math.min(end, nextMidnight(cursor));
    byDay.set(day, (byDay.get(day) ?? 0) + Math.round((sliceEnd - cursor) / MIN));
    cursor = sliceEnd;
  }
  return byDay;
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
  for (const s of stops) {
    // An open stop carries its minutes, not its end; that end is rebuilt so the split keeps the total.
    const end = s.endedAt ?? new Date(new Date(s.startedAt).getTime() + s.minutes * MIN).toISOString();
    for (const [day, minutes] of stopMinutesByDay(s.startedAt, end)) {
      row(s.vehicleId, day).stopMinutes += minutes;
    }
  }
  return [...rows.values()].sort((a, b) => b.day.localeCompare(a.day) || a.vehicleId.localeCompare(b.vehicleId));
}

const cell = (v: string | number): string => {
  let s = String(v);
  // A leading = + - @ makes Excel run the cell as a formula, and vehicle names are typed by people.
  // The vehicles export already guards this; the reports export did not.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV text that Excel opens with Arabic intact (UTF-8 byte order mark first). */
export function toCsv(headers: string[], rows: (string | number)[][]): string {
  return '\uFEFF' + [headers, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

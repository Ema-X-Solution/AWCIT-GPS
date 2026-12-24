/**
 * أقل من السرعة المسموح بها: the trips whose fastest reading never reached the allowed speed.
 *
 * The mirror of السرعة الزائدة over the same period, in the same six columns: when the trip started
 * and ended, how long it lasted, the fastest and the average speed it reached, and where it began.
 * A trip qualifies only when its own maximum stays under the limit, so a trip that touched the limit
 * and came back down is not in this list.
 *
 * The reference prints one count under the table and nothing else; the limit is the one chosen in
 * the form, so it does not repeat it beside the count.
 */

import { Cell, ReportColumn, SummaryItem, duration, mapCell, speed, stampTimeFirst } from './report-doc';
import { TripRow } from './report-segments';

/** One trip under the limit, cut to the report's own period. */
export interface UnderTrip {
  vehicleId: string;
  start: Date;
  end: Date;
  seconds: number;
  distanceM: number;
  maxSpeedKmh: number;
  lat: number;
  lon: number;
}

const clamp = (d: Date, from: Date, to: Date): Date => (d < from ? from : d > to ? to : d);

/** The trips of a period whose fastest reading stayed under the limit, oldest first. */
export function underspeedTrips(trips: TripRow[], limit: number, from: Date, to: Date): UnderTrip[] {
  const out: UnderTrip[] = [];
  for (const t of trips) {
    const start = clamp(t.startedAt, from, to);
    const end = clamp(t.endedAt ?? t.nextStart ?? to, from, to);
    const seconds = (end.getTime() - start.getTime()) / 1000;
    if (seconds <= 0) continue;
    if (!(t.maxSpeedKmh < limit)) continue;
    out.push({
      vehicleId: t.vehicleId, start, end, seconds,
      distanceM: t.distanceM, maxSpeedKmh: t.maxSpeedKmh,
      lat: t.startLat, lon: t.startLon,
    });
  }
  // Chronological on purpose: the reference lists these oldest first, unlike its overspeed sheet.
  return out.sort((a, b) => a.start.getTime() - b.start.getTime() || a.vehicleId.localeCompare(b.vehicleId));
}

/** The table: their six columns, and the device name when the report covers more than one vehicle. */
export function underspeedTable(
  rows: UnderTrip[],
  opts: { devices: { id: string; name: string }[]; tz: string; lang: 'ar' | 'en' },
): { columns: ReportColumn[]; rows: Cell[][] } {
  const columns: ReportColumn[] = [
    { key: 'start', ar: 'بداية', en: 'Start' },
    { key: 'end', ar: 'النهاية', en: 'End' },
    { key: 'duration', ar: 'مدة', en: 'Duration' },
    { key: 'maxSpeed', ar: 'أقصى سرعة', en: 'Max speed', align: 'end' },
    { key: 'avgSpeed', ar: 'متوسط السرعة', en: 'Average speed', align: 'end' },
    { key: 'location', ar: 'الموقع', en: 'Location' },
  ];
  const multi = opts.devices.length > 1;
  if (multi) columns.unshift({ key: 'device', ar: 'جهاز', en: 'Device' });
  const name = new Map(opts.devices.map((d) => [d.id, d.name]));
  const cells = rows.map((t) => {
    // The trip's average is its distance over its own duration, not the mean of its readings.
    const avg = t.seconds > 0 ? t.distanceM / 1000 / (t.seconds / 3600) : 0;
    const row: Cell[] = [
      // Clock before the day: the reference's own sheet prints this family's times that way.
      stampTimeFirst(t.start, opts.tz),
      stampTimeFirst(t.end, opts.tz),
      duration(t.seconds, opts.lang),
      speed(t.maxSpeedKmh),
      speed(avg),
      mapCell(t.lat, t.lon),
    ];
    if (multi) row.unshift(name.get(t.vehicleId) ?? '');
    return row;
  });
  return { columns, rows: cells };
}

/** The one line under the table. */
export function underspeedSummary(rows: UnderTrip[]): SummaryItem[] {
  return [{ ar: 'عدد السرعات الأقل من السرعة المسموح به', en: 'Runs under the allowed speed', value: String(rows.length) }];
}

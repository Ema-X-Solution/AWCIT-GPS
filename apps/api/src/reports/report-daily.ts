/**
 * The daily sheets: the hours a vehicle worked, the distance it covered, and the log of where it was.
 *
 * Their own files for these types are not in the set we were given, so the columns are ours and the
 * arithmetic is the arithmetic the rest of the reports already use: a day is cut in the report's own
 * timezone, the distance is the trips' own distance, and the working day is the span between the
 * first and last reading that carried the ignition bit, with the time the engine actually ran beside
 * it. A device that never sends the bit leaves both a dash rather than a zero, which is a different
 * statement.
 */

import { Cell, ReportColumn, distanceCell, duration, km, mapCell, speed, stamp } from './report-doc';

/** One device's day: when it started, when it stopped, and how long the engine ran. */
export interface WorkDay {
  vehicleId: string;
  day: string;
  firstOn: Date | null;
  lastOn: Date | null;
  engineSeconds: number | null;
  metres: number;
}

const dash: Cell = '—';

/** ساعات العمل يوميا: the working day per device per day. */
export function workHoursTable(
  days: WorkDay[],
  devices: Array<{ id: string; name: string }>,
  opts: { lang: 'ar' | 'en'; tz: string },
): { columns: ReportColumn[]; rows: Cell[][] } {
  const columns: ReportColumn[] = [
    { key: 'device', ar: 'جهاز', en: 'Device' },
    { key: 'date', ar: 'تاريخ', en: 'Date' },
    { key: 'start', ar: 'بداية العمل', en: 'Started' },
    { key: 'end', ar: 'نهاية العمل', en: 'Stopped' },
    { key: 'worked', ar: 'ساعات العمل', en: 'Hours worked', align: 'end' },
  ];
  const name = new Map(devices.map((d) => [d.id, d.name]));
  const rows: Cell[][] = days.map((d) => [
    name.get(d.vehicleId) ?? '',
    d.day,
    d.firstOn ? stamp(d.firstOn, opts.tz) : dash,
    d.lastOn ? stamp(d.lastOn, opts.tz) : dash,
    d.engineSeconds === null ? dash : duration(d.engineSeconds, opts.lang),
  ]);
  return { columns, rows };
}

/** المسافة اليومية للسائق: the distance a device covered each day. */
export function dailyDistanceTable(
  days: WorkDay[],
  devices: Array<{ id: string; name: string }>,
  opts: { lang: 'ar' | 'en' },
): { columns: ReportColumn[]; rows: Cell[][]; summary: Array<{ ar: string; en: string; value: string }> } {
  const columns: ReportColumn[] = [
    { key: 'device', ar: 'جهاز', en: 'Device' },
    { key: 'date', ar: 'تاريخ', en: 'Date' },
    { key: 'distance', ar: 'مسافة', en: 'Distance', align: 'end' },
  ];
  const name = new Map(devices.map((d) => [d.id, d.name]));
  const rows: Cell[][] = days.map((d) => [name.get(d.vehicleId) ?? '', d.day, distanceCell(d.metres, opts.lang)]);
  const total = days.reduce((a, d) => a + d.metres, 0);
  return { columns, rows, summary: [{ ar: 'المسافة الإجمالية', en: 'Total distance', value: `${km(total)} km` }] };
}

/** A reading as the simplified object log prints it. */
export interface LogPoint {
  vehicleId: string;
  ts: Date;
  lat: number;
  lon: number;
  speedKmh: number;
}

/** سجل الكائنات / مبسط: the readings themselves, newest first, with nothing but where and how fast. */
export function objectLogTable(
  points: LogPoint[],
  devices: Array<{ id: string; name: string }>,
  opts: { lang: 'ar' | 'en'; tz: string },
): { columns: ReportColumn[]; rows: Cell[][] } {
  const columns: ReportColumn[] = [
    { key: 'device', ar: 'جهاز', en: 'Device' },
    { key: 'time', ar: 'تاريخ', en: 'Date' },
    { key: 'location', ar: 'الموقع', en: 'Location' },
    { key: 'speed', ar: 'السرعة', en: 'Speed', align: 'end' },
  ];
  const name = new Map(devices.map((d) => [d.id, d.name]));
  const rows: Cell[][] = [...points]
    .sort((a, b) => b.ts.getTime() - a.ts.getTime())
    .map((p) => [name.get(p.vehicleId) ?? '', stamp(p.ts, opts.tz), mapCell(p.lat, p.lon), speed(p.speedKmh)]);
  return { columns, rows };
}

/** The bars ساعات المحرك يوميا رسم بياني draws: one per day, its hours as the number. */
export function engineHoursBars(days: WorkDay[]): { title: { ar: string; en: string }; unit: string; bars: Array<{ label: string; value: number }> } {
  return {
    title: { ar: 'ساعات المحرك يوميا', en: 'Engine hours by day' },
    unit: 'ساعة',
    bars: days.map((d) => ({
      label: d.day,
      value: Math.round(((d.engineSeconds ?? 0) / 3600) * 100) / 100,
    })),
  };
}

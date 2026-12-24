/**
 * The trip sheet and the trip statement: one row per trip, read from the trips table.
 *
 * Both reports describe the same drive twice. ورقة سفر مخصصة asks where it started and ended, how
 * long it took, when it left, when it came back and what it averaged; بيان الحركة للرحلة adds the
 * odometer at each end. Everything here is arithmetic over the trips already stored, so a render
 * draws the same numbers a request serves.
 */

import { Cell, ReportColumn, distanceCell, duration, mapCellLatFirst, speed, stamp } from './report-doc';
import { TripRow } from './report-segments';
import { odometerMetres } from './report-distance';

/** One trip, with what the period knows about the time spent at the far end. */
export interface TripVisit {
  vehicleId: string;
  device: string;
  startedAt: Date;
  endedAt: Date;
  /** When the vehicle left the place it had stopped at, which is the next trip's start. */
  leftAt: Date | null;
  distanceM: number;
  maxSpeedKmh: number;
  avgSpeedKmh: number;
  startLat: number;
  startLon: number;
  endLat: number | null;
  endLon: number | null;
  /** The odometer at each end, when the device sent one. */
  odoStart: number | null;
  odoEnd: number | null;
}

const dash: Cell = '—';

/**
 * Turns the trips into visits, in the order they happened.
 *
 * `nextStart` is the same vehicle's following trip, so the gap between a trip's end and the next
 * trip's start is the time spent at the place it stopped: that is what the sheet prints as the time
 * at the location, and the next start is when it left.
 */
export function tripVisits(
  trips: TripRow[],
  opts: {
    devices: Array<{ id: string; name: string }>;
    odoAt: (vehicleId: string, at: Date) => number | null;
  },
): TripVisit[] {
  const deviceName = new Map(opts.devices.map((d) => [d.id, d.name]));
  return trips
    .filter((t) => t.endedAt)
    .map((t) => {
      const endedAt = t.endedAt as Date;
      const seconds = (endedAt.getTime() - t.startedAt.getTime()) / 1000;
      const odoStart = opts.odoAt(t.vehicleId, t.startedAt);
      const odoEnd = opts.odoAt(t.vehicleId, endedAt);
      // What the vehicle counted itself wins over the trip's own sum, which was built from readings
      // that may include a device's 0,0 points. A trip with no odometer at both ends keeps the sum.
      const distanceM = odometerMetres(odoStart, odoEnd) ?? t.distanceM;
      return {
        vehicleId: t.vehicleId,
        device: deviceName.get(t.vehicleId) ?? '',
        startedAt: t.startedAt,
        endedAt,
        leftAt: t.nextStart,
        distanceM,
        maxSpeedKmh: t.maxSpeedKmh,
        avgSpeedKmh: seconds > 0 ? (distanceM / 1000) / (seconds / 3600) : 0,
        startLat: t.startLat,
        startLon: t.startLon,
        endLat: t.endLat,
        endLon: t.endLon,
        odoStart,
        odoEnd,
      };
    })
    .sort((a, b) => a.device.localeCompare(b.device) || a.startedAt.getTime() - b.startedAt.getTime());
}

const odoCell = (value: number | null): Cell => (value === null ? dash : `km ${value.toFixed(2)}`);

/** ورقة سفر مخصصة: the sheet, one row per trip. */
export function travelSheetTable(
  visits: TripVisit[],
  opts: { lang: 'ar' | 'en'; tz: string },
): { columns: ReportColumn[]; rows: Cell[][]; summary: Array<{ ar: string; en: string; value: string }> } {
  const { lang, tz } = opts;
  const columns: ReportColumn[] = [
    { key: 'fromPlace', ar: 'موفع A', en: 'Place A' },
    { key: 'end', ar: 'النهاية', en: 'End' },
    { key: 'toPlace', ar: 'موفع B', en: 'Place B' },
    { key: 'length', ar: 'طول الطريق', en: 'Trip length', align: 'end' },
    { key: 'duration', ar: 'مدة', en: 'Duration', align: 'end' },
    { key: 'left', ar: 'اليسار', en: 'Left' },
    { key: 'departure', ar: 'وقت المغادرة', en: 'Departure' },
    { key: 'atPlace', ar: 'الوقت في الموقع', en: 'Time at the place', align: 'end' },
    { key: 'avgSpeed', ar: 'متوسط السرعة', en: 'Average speed', align: 'end' },
    { key: 'maxSpeed', ar: 'اقصى سرعة', en: 'Max speed', align: 'end' },
  ];
  // Their sheet reads: it left the origin (اليسار), it arrived at the far end (وقت المغادرة), it left
  // that place again (النهاية), and the time it stood there is the gap between the last two. A trip
  // with nothing after it has not left yet, so النهاية and the time at the place are dashes.
  const rows = visits.map((v) => [
    mapCellLatFirst(v.startLat, v.startLon),
    v.leftAt ? stamp(v.leftAt, tz) : dash,
    v.endLat === null || v.endLon === null ? dash : mapCellLatFirst(v.endLat, v.endLon),
    distanceCell(v.distanceM, lang),
    duration((v.endedAt.getTime() - v.startedAt.getTime()) / 1000, lang),
    stamp(v.startedAt, tz),
    stamp(v.endedAt, tz),
    v.leftAt ? duration((v.leftAt.getTime() - v.endedAt.getTime()) / 1000, lang) : dash,
    speed(v.avgSpeedKmh),
    speed(v.maxSpeedKmh),
  ]);
  // The reference closes the sheet with the two totals a reader checks first: how far and how long.
  const summary = [
    { ar: 'طول الطريق', en: 'Trip length', value: distanceCell(visits.reduce((a, v) => a + v.distanceM, 0), lang) },
    {
      ar: 'مدة التحرك', en: 'Moving time',
      value: duration(visits.reduce((a, v) => a + (v.endedAt.getTime() - v.startedAt.getTime()) / 1000, 0), lang),
    },
  ];
  return { columns, rows, summary };
}

/**
 * بيان الحركة للرحلة: the same trip with the odometer at each end, and the driver's kind, which we
 * do not record: their own file prints غير متاح, and a dash says the same thing without pretending
 * to a value.
 */
export function tripStatementTable(
  visits: TripVisit[],
  opts: { lang: 'ar' | 'en'; tz: string },
): { columns: ReportColumn[]; rows: Cell[][]; headerGroups: Array<{ ar: string; en: string; columns: number[] }> } {
  const { lang, tz } = opts;
  const columns: ReportColumn[] = [
    { key: 'tripStart', ar: 'بداية الطريق', en: 'Trip start' },
    { key: 'fromPlace', ar: 'موفع A', en: 'Place A' },
    { key: 'odoA', ar: 'A', en: 'A', align: 'end' },
    { key: 'tripEnd', ar: 'نهاية الطريق', en: 'Trip end' },
    { key: 'toPlace', ar: 'موفع B', en: 'Place B' },
    { key: 'odoB', ar: 'B', en: 'B', align: 'end' },
    { key: 'duration', ar: 'مدة', en: 'Duration', align: 'end' },
    { key: 'length', ar: 'طول الطريق', en: 'Trip length', align: 'end' },
    { key: 'driverKind', ar: 'سائق النوع', en: 'Driver kind' },
  ];
  const rows = visits.map((v) => [
    stamp(v.startedAt, tz),
    mapCellLatFirst(v.startLat, v.startLon),
    odoCell(v.odoStart),
    stamp(v.endedAt, tz),
    v.endLat === null || v.endLon === null ? dash : mapCellLatFirst(v.endLat, v.endLon),
    odoCell(v.odoEnd),
    duration((v.endedAt.getTime() - v.startedAt.getTime()) / 1000, lang),
    distanceCell(v.distanceM, lang),
    dash,
  ]);
  // Their own header puts one عداد المسافات label over the two odometer columns, which is what the
  // two-row header is for: the label once above, and A and B named again under it.
  return { columns, rows, headerGroups: [{ ar: 'عداد المسافات', en: 'Odometer', columns: [2, 5] }] };
}

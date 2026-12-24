/**
 * السرعة الزائدة - سجلات مركبة محددة: one vehicle's overspeed runs, in the reference's own columns.
 *
 * The table is the runs we already compute for the overspeed report, laid out the way this sheet
 * lays them out: the serial, the day, the place, the heading, the speed it reached, the limit, the
 * allowance above it, when the run started and ended, how long it lasted, and the three behaviour
 * marks their own file prints.
 *
 * Three of those we do not record: the heading, the allowance above the limit, and the behaviour
 * marks. The reference prints `false` in each mark and a number in the allowance; a dash is the
 * honest answer for a value nothing measured, so the marks print as a dash here.
 */

import { Cell, ReportColumn, SummaryItem, distanceCell, duration, mapCellLatFirst, speed, stampDateFirst } from './report-doc';
import { GeneralDay } from './report-general';

/** One run above the limit, as the sheet needs it. */
export interface SelectedRun {
  vehicleId: string;
  start: Date;
  end: Date;
  maxSpeed: number;
  avgSpeed: number;
  lat: number | null;
  lon: number | null;
}

const dash: Cell = '—';

/** Their table, in their order. */
export function overspeedSelectedTable(
  runs: SelectedRun[],
  limit: number,
  opts: { lang: 'ar' | 'en'; tz: string },
): { columns: ReportColumn[]; rows: Cell[][] } {
  const { tz } = opts;
  const columns: ReportColumn[] = [
    { key: 'serial', ar: 'SL#', en: 'SL#', align: 'end' },
    { key: 'date', ar: 'تاريخ', en: 'Date' },
    { key: 'place', ar: 'الموقع', en: 'Location' },
    { key: 'heading', ar: 'الاتجاه', en: 'Heading' },
    { key: 'speed', ar: 'السرعة', en: 'Speed', align: 'end' },
    { key: 'limit', ar: 'السرعة المسموحة', en: 'Speed limit', align: 'end' },
    { key: 'allowance', ar: 'الحد الأقصى للمسموح به', en: 'Allowed maximum', align: 'end' },
    { key: 'arrived', ar: 'وقت الوصول', en: 'Arrived' },
    { key: 'left', ar: 'وقت المغادرة', en: 'Left' },
    { key: 'duration', ar: 'O/S hh:mm:ss', en: 'O/S hh:mm:ss', align: 'end' },
    { key: 'trafficMarks', ar: 'علامات المرور', en: 'Traffic marks' },
    { key: 'notes', ar: 'ملاحظات', en: 'Notes' },
    { key: 'fuel', ar: 'استهلاك الوقود', en: 'Fuel used' },
  ];
  const rows = runs.map((run, i) => [
    String(i + 1),
    stampDateFirst(run.start, tz),
    mapCellLatFirst(run.lat, run.lon),
    dash,
    speed(run.maxSpeed),
    speed(limit),
    dash,
    stampDateFirst(run.start, tz),
    stampDateFirst(run.end, tz),
    duration((run.end.getTime() - run.start.getTime()) / 1000, opts.lang),
    dash,
    dash,
    dash,
  ]);
  return { columns, rows };
}

/**
 * The block above the table. The plate, the asset number and the group are fields our catalog does
 * not carry yet, so they print a dash; the totals are figures we do have, from the same day the
 * table covers.
 */
export function overspeedSelectedSummary(
  merged: GeneralDay | null,
  runs: SelectedRun[],
  limit: number,
  opts: { lang: 'ar' | 'en' },
): SummaryItem[] {
  const { lang } = opts;
  const pair = (ar: string, en: string, value: Cell): SummaryItem => ({ ar, en, value: String(value) });
  const top = runs.reduce((a, r) => Math.max(a, r.maxSpeed), 0);
  const average = runs.length ? runs.reduce((a, r) => a + r.avgSpeed, 0) / runs.length : 0;
  return [
    pair('رقم لوحة', 'Plate', dash),
    pair('المجموع وقت الرحلة', 'Total trip time', merged ? duration(merged.movingSeconds, lang) : dash),
    pair('التسجيل / رقم الاصول', 'Registration / asset number', dash),
    pair('المجموع مسافة', 'Total distance', merged ? distanceCell(merged.metres, lang) : dash),
    pair('مديرية / مجموعة شركة نفط الكويت', 'Directorate / KPC group', dash),
    pair('وقف العدد', 'Stop count', merged ? String(merged.stopCount) : dash),
    pair('ساعات المحرك', 'Engine hours', merged ? duration(merged.engineSeconds ?? 0, lang) : dash),
    pair('عدد السرعة الزائدة', 'Overspeed count', String(runs.length)),
    pair('الحد المسموح', 'Speed limit', speed(limit)),
    pair('اقصى سرعة', 'Max speed', runs.length ? speed(top) : dash),
    pair('متوسط السرعة', 'Average speed', runs.length ? speed(average) : dash),
  ];
}

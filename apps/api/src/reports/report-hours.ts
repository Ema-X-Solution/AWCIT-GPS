/**
 * ساعات المحرك يوميا: the device's own hour meter, read at the start and the end of each day.
 *
 * This is not the engine-on time the general-information family adds up from the ignition bit. It is
 * the counter the device itself keeps, the way the odometer report reads the odometer, so the
 * difference between the two ends of a day is what the hour meter advanced that day.
 *
 * A device that never reports the counter leaves both ends a dash and the difference a dash too: a
 * zero there would read as an engine that never ran.
 *
 * The two figures are not reconciled on purpose. ساعات المحرك in the general-information family is
 * engine-on time added up from the ignition bit, which answers "how long did the engine run"; this
 * answers "how far did the meter move". On a device that reports both they will differ, and neither
 * is wrong.
 */

import { Cell, ReportColumn } from './report-doc';

/** First and last hour-meter reading of one device's day. */
export interface HoursRow {
  vehicleId: string;
  /** The day, as `YYYY-MM-DD` in the report's own timezone. */
  day: string;
  firstHours: number | null;
  lastHours: number | null;
}

const dash: Cell = '—';
const fix = (n: number | null): Cell => (n === null ? dash : n.toFixed(2));

/**
 * Their table: the device, the day, the counter at each end, and how far it moved. The totals row
 * carries their own label and the sum under the last column; the three middle cells stay empty
 * because a sum of meters is not a meter.
 *
 * The number in their label, المجموع (1), is read as the count of devices added up: nothing else in
 * the sheet explains a 1 there, and a two-device file would settle it. Until one turns up, the label
 * prints the device count.
 */
export function engineHoursDailyTable(
  rows: HoursRow[],
  devices: Array<{ id: string; name: string }>,
  opts: { lang: 'ar' | 'en' },
): { columns: ReportColumn[]; rows: Cell[][]; totals: Cell[] } {
  const columns: ReportColumn[] = [
    { key: 'device', ar: 'جهاز', en: 'Device' },
    { key: 'date', ar: 'تاريخ', en: 'Date' },
    { key: 'from', ar: 'من (ساعه)', en: 'From (hours)', align: 'end' },
    { key: 'to', ar: 'إلى (ساعه)', en: 'To (hours)', align: 'end' },
    { key: 'difference', ar: 'فرق (ساعه)', en: 'Difference (hours)', align: 'end' },
  ];
  const name = new Map(devices.map((d) => [d.id, d.name]));
  // The reference writes this column year first, and the day arrives that way already.
  const cells = rows.map((r) => [
    name.get(r.vehicleId) ?? '',
    r.day,
    fix(r.firstHours),
    fix(r.lastHours),
    r.firstHours !== null && r.lastHours !== null ? (r.lastHours - r.firstHours).toFixed(2) : dash,
  ]);
  let total = 0;
  let measured = 0;
  for (const r of rows) {
    if (r.firstHours === null || r.lastHours === null) continue;
    total += r.lastHours - r.firstHours;
    measured += 1;
  }
  const label = opts.lang === 'ar' ? `المجموع (${devices.length})` : `Total (${devices.length})`;
  return {
    columns,
    rows: cells,
    totals: ['', label, '', '', measured > 0 ? total.toFixed(2) : dash],
  };
}

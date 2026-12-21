/**
 * The fuel and temperature readings, and the two events read out of them.
 *
 * A sensor report is the device's own trace over the period: the level it reported, when it reported
 * it. A refill is a rise in that trace and a theft is a fall, so both are read from the same readings
 * the chart draws rather than from a separate table, and the thresholds are the only judgement in
 * here: a litre is the smallest rise that is a refill and not a wobble, and five litres the smallest
 * fall that is a loss and not a slope.
 *
 * Neither their refill nor their theft file exists in the set we were given, so the columns of those
 * two tables are ours; the chart's shape comes from their own fuel and temperature pages.
 */

import { Cell, ChartSeries, ReportColumn, SummaryItem, duration, stamp } from './report-doc';

export interface SensorReading {
  vehicleId: string;
  ts: Date;
  value: number;
}

/** The smallest rise that counts as a refill, and the smallest fall that counts as a loss. */
export const REFILL_LITRES = 1;
export const THEFT_LITRES = 5;

/** One jump in the trace: the reading before it and the reading after it. */
export interface FuelEvent {
  vehicleId: string;
  at: Date;
  before: number;
  after: number;
  litres: number;
}

const byTime = (a: SensorReading, b: SensorReading) => a.ts.getTime() - b.ts.getTime();

/** The trace the chart draws, one device's readings in the order they arrived. */
export function sensorSeries(
  readings: SensorReading[],
  opts: { vehicleId: string; title: { ar: string; en: string }; unit: string },
): ChartSeries {
  const points = readings
    .filter((r) => r.vehicleId === opts.vehicleId)
    .sort(byTime)
    .map((r) => ({ at: r.ts, value: r.value }));
  return { title: opts.title, unit: opts.unit, points };
}

/** The rises (or the falls) in one device's trace, in the order they happened. */
export function fuelEvents(readings: SensorReading[], direction: 'up' | 'down', vehicleId?: string): FuelEvent[] {
  const byVehicle = new Map<string, SensorReading[]>();
  for (const r of readings) {
    if (vehicleId && r.vehicleId !== vehicleId) continue;
    byVehicle.set(r.vehicleId, [...(byVehicle.get(r.vehicleId) ?? []), r]);
  }
  const events: FuelEvent[] = [];
  for (const [id, list] of byVehicle) {
    const sorted = [...list].sort(byTime);
    for (let i = 1; i < sorted.length; i++) {
      const before = sorted[i - 1].value;
      const after = sorted[i].value;
      const delta = after - before;
      if (direction === 'up' && delta >= REFILL_LITRES) {
        events.push({ vehicleId: id, at: sorted[i].ts, before, after, litres: delta });
      }
      if (direction === 'down' && -delta >= THEFT_LITRES) {
        events.push({ vehicleId: id, at: sorted[i].ts, before, after, litres: -delta });
      }
    }
  }
  return events.sort((a, b) => a.at.getTime() - b.at.getTime() || a.vehicleId.localeCompare(b.vehicleId));
}

/** The table for the refills and the thefts: when, what the level was either side, and how much moved. */
export function fuelEventTable(
  events: FuelEvent[],
  devices: Array<{ id: string; name: string }>,
  opts: { lang: 'ar' | 'en'; tz: string; unit: string },
): { columns: ReportColumn[]; rows: Cell[][]; summary: SummaryItem[] } {
  const columns: ReportColumn[] = [
    { key: 'device', ar: 'جهاز', en: 'Device' },
    { key: 'time', ar: 'الوقت', en: 'Time' },
    { key: 'before', ar: 'قبل', en: 'Before', align: 'end' },
    { key: 'after', ar: 'بعد', en: 'After', align: 'end' },
    { key: 'amount', ar: 'الكمية', en: 'Amount', align: 'end' },
  ];
  const name = new Map(devices.map((d) => [d.id, d.name]));
  const rows: Cell[][] = events.map((e) => [
    name.get(e.vehicleId) ?? '',
    stamp(e.at, opts.tz),
    `${e.before.toFixed(1)} ${opts.unit}`.trim(),
    `${e.after.toFixed(1)} ${opts.unit}`.trim(),
    `${e.litres.toFixed(1)} ${opts.unit}`.trim(),
  ]);
  const total = events.reduce((a, e) => a + e.litres, 0);
  return {
    columns, rows,
    summary: [{ ar: 'الإجمالي', en: 'Total', value: `${total.toFixed(1)} ${opts.unit}`.trim() }],
  };
}

/** What the period says about the trace: the ends, the extremes and how long it covers. */
export function sensorSummary(
  readings: SensorReading[],
  opts: { lang: 'ar' | 'en'; unit: string; seconds?: number },
): SummaryItem[] {
  if (!readings.length) return [];
  const values = readings.map((r) => r.value);
  const sorted = [...readings].sort(byTime);
  const first = sorted[0].value;
  const last = sorted[sorted.length - 1].value;
  const items: SummaryItem[] = [
    { ar: 'القراءة الأولى', en: 'First reading', value: `${first.toFixed(1)} ${opts.unit}`.trim() },
    { ar: 'القراءة الأخيرة', en: 'Last reading', value: `${last.toFixed(1)} ${opts.unit}`.trim() },
    { ar: 'الفرق', en: 'Change', value: `${(last - first).toFixed(1)} ${opts.unit}`.trim() },
    { ar: 'أدنى قراءة', en: 'Lowest', value: `${Math.min(...values).toFixed(1)} ${opts.unit}`.trim() },
    { ar: 'أعلى قراءة', en: 'Highest', value: `${Math.max(...values).toFixed(1)} ${opts.unit}`.trim() },
    { ar: 'عدد القراءات', en: 'Readings', value: String(readings.length) },
  ];
  if (opts.seconds !== undefined) {
    items.push({ ar: 'المدة', en: 'Duration', value: duration(opts.seconds, opts.lang) });
  }
  return items;
}

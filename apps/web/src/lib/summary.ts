/**
 * The summary screen's contract: the five cards, the periods each one offers, and the arithmetic the
 * two charts are drawn with. Pure, so the geometry can be tested without a browser.
 *
 * The card names, their order and their periods are the reference platform's own
 * (measured 2026-12-22): the four small cards in a row, then the distance chart across the page.
 */
export type SummaryCardName =
  | 'device_activity' | 'latest_events' | 'device_status_counts' | 'latest_tasks' | 'device_distance';

export type SummaryPeriod = 'day' | 'week' | 'month';

export interface SummaryCardMeta {
  name: SummaryCardName;
  /** The i18n key of the card's title, under `summary`. */
  title: 'devicesActivity' | 'alertsCount' | 'devices' | 'tasks' | 'distanceTravelled';
  /** The glyph the header draws: the reference uses a device, a bell and a tasks mark. */
  icon: 'device' | 'bell' | 'tasks';
  /** Whether the card carries the period filter (⋮). */
  period: boolean;
  /** The card takes the whole row instead of a quarter of it. */
  wide?: boolean;
}

export const SUMMARY_CARDS: SummaryCardMeta[] = [
  { name: 'device_activity', title: 'devicesActivity', icon: 'device', period: false },
  { name: 'latest_events', title: 'alertsCount', icon: 'bell', period: true },
  { name: 'device_status_counts', title: 'devices', icon: 'device', period: false },
  { name: 'latest_tasks', title: 'tasks', icon: 'tasks', period: true },
  { name: 'device_distance', title: 'distanceTravelled', icon: 'device', period: true, wide: true },
];

/** The periods the reference offers per card; the distance chart has no month. */
export function periodsFor(name: SummaryCardName): SummaryPeriod[] {
  if (name === 'device_distance') return ['day', 'week'];
  return ['day', 'week', 'month'];
}

export const SUMMARY_CARDS_KEY = 'awcit.summary.cards';

/** The cards the account chose to show, in the reference's order. */
export function shownCards(hidden: string[]): SummaryCardMeta[] {
  return SUMMARY_CARDS.filter((c) => !hidden.includes(c.name));
}

export interface CardAnswer<T> { card: SummaryCardName; period: SummaryPeriod | null; periods: SummaryPeriod[]; data: T }

export interface StatusCount { key: string; count: number }
export interface DeviceActivity { statuses: StatusCount[] }
export interface DeviceStatusCounts { rows: StatusCount[] }
export interface AlertCounts { alerts: { type: string; count: number }[] }
export interface TaskCounts { tasks: { status: string; count: number }[] }
export interface DistanceSeries { vehicleId: string; name: string; values: number[] }
export interface DeviceDistance { buckets: string[]; series: DistanceSeries[] }

/** The doughnut's two slices, in the reference's colours: connected green, not connected red. */
export const DONUT_COLORS: Record<string, string> = { online: '#6AD09D', offline: '#DF1B41' };

export interface DonutSlice { key: string; count: number; color: string; from: number; to: number }

/**
 * The slices of the doughnut in order, each with the fraction it starts and ends at.
 * An empty fleet draws no slice at all rather than one full ring, which would read as "all offline".
 */
export function donutSlices(statuses: StatusCount[]): DonutSlice[] {
  const total = statuses.reduce((sum, s) => sum + Math.max(0, s.count), 0);
  if (total <= 0) return [];
  let at = 0;
  return statuses.map((s) => {
    const fraction = Math.max(0, s.count) / total;
    const slice = { key: s.key, count: s.count, color: DONUT_COLORS[s.key] ?? '#AAB3C0', from: at, to: at + fraction };
    at += fraction;
    return slice;
  });
}

/** The percentage a slice reads as, rounded the way the screen shows it. */
export const sharePercent = (count: number, total: number): number => (total > 0 ? Math.round((count / total) * 100) : 0);

/**
 * The colours of the distance chart's series. The reference picks a random hue on every render, so
 * the same car changes colour when the page is reloaded; here the hue is the series' own index, so a
 * car keeps its colour and two screenshots can be compared.
 */
const SERIES_HUES = [200, 145, 330, 25, 265, 95, 175, 45, 300, 120, 240, 15];
export function seriesColor(index: number): string {
  const hue = SERIES_HUES[index % SERIES_HUES.length];
  return `hsl(${hue}, 70%, 50%)`;
}

/** Round ticks from zero to a little above the tallest bar: 0, 50, 100 … for a 297 km week. */
export function axisTicks(max: number, count = 6): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / Math.max(1, count - 1);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? raw;
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 1000; v += step) ticks.push(Math.round(v * 100) / 100);
  return ticks;
}

export interface BarRect { key: string; seriesIndex: number; bucket: number; x: number; y: number; width: number; height: number; color: string }

/**
 * The bars of the distance chart, laid out in the chart's own coordinates: one group per bucket,
 * one bar per vehicle inside it. Groups are spread evenly; the bars in a group share its width.
 */
export function barRects(series: DistanceSeries[], buckets: number, width: number, height: number, ticks: number[]): BarRect[] {
  const top = ticks.length ? ticks[ticks.length - 1] : 1;
  if (!series.length || buckets <= 0 || top <= 0) return [];
  const groupWidth = width / buckets;
  const inner = groupWidth * 0.78;
  const barWidth = Math.max(1, inner / series.length);
  const rects: BarRect[] = [];
  series.forEach((s, seriesIndex) => {
    for (let b = 0; b < buckets; b += 1) {
      const value = s.values[b] ?? 0;
      if (value <= 0) continue;
      const h = (value / top) * height;
      rects.push({
        key: `${s.vehicleId}-${b}`,
        seriesIndex,
        bucket: b,
        x: b * groupWidth + (groupWidth - inner) / 2 + seriesIndex * barWidth,
        y: height - h,
        width: Math.max(1, barWidth - 1),
        height: h,
        color: seriesColor(seriesIndex),
      });
    }
  });
  return rects;
}

/** A bucket's axis label: the day as dd/mm, or the hour as HH:00. */
export function bucketLabel(key: string, unit: 'hour' | 'day'): string {
  if (unit === 'hour') return `${key.slice(11, 13)}:00`;
  const [, month, day] = key.split('-');
  return `${day}/${month}`;
}

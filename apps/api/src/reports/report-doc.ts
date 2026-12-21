/**
 * What a generated report is, before it becomes a file.
 *
 * The generator produces one document; the four renderers (HTML, PDF, XLSX, JSON) only read it. That
 * keeps the numbers in one place and lets a new report type be a new query and a column list, not a
 * new template. A chart or a RAG block is a later addition to this shape, not a new pipeline.
 */

export type Cell = string | number | { text: string; href?: string };

export interface ReportColumn {
  key: string;
  ar: string;
  en: string;
  /** Numbers sit at the start of the cell in Arabic and at the end in English, like the reference. */
  align?: 'start' | 'end';
}

export interface SummaryItem {
  ar: string;
  en: string;
  value: string;
}

/**
 * How many of the summary's items fill the leading column, when the panel is read down one column
 * before the next rather than across. معلومات عامة is the case: eight trip figures on the reading
 * edge and four engine figures beside them, so the columns are not halves of the same list.
 */
export type SummarySplit = number;

/** One bar of a chart: what it measures, and the number it carries. */
export interface ChartBar {
  label: string;
  value: number;
}

/**
 * A chart block. The document carries the numbers and their labels; each renderer draws them in its
 * own way, so a chart is an addition to this shape rather than a second pipeline.
 */
export interface ReportChart {
  title: { ar: string; en: string };
  /** What the bars count, printed beside each value ("مرة", "kph"). */
  unit: string;
  bars: ChartBar[];
}

/** One reading of a line chart: when the device sent it, and what it read. */
export interface ChartPoint {
  at: Date;
  value: number;
}

/**
 * A line chart over the period, for the types that are a sensor's own trace rather than a table: the
 * fuel level, the temperature. The document carries the readings and the unit; the geometry is
 * computed once in report-chart.ts so the HTML and the PDF draw the same line.
 */
export interface ChartSeries {
  title: { ar: string; en: string };
  /** What the value axis measures, printed after the number ("L", "°C"). */
  unit: string;
  points: ChartPoint[];
}

/**
 * A second header row: the columns a moving row fills and a stopped row does not are gathered under
 * one label above them, the way the reference draws the movement report. The group's own label sits
 * on the first row and its columns are named again on the second.
 */
export interface ReportHeaderGroup {
  ar: string;
  en: string;
  /** The indices of the columns the group covers, in `columns`. */
  columns: number[];
}

export interface ReportDevice {
  id: string;
  name: string;
  plate: string | null;
}

export interface ReportDoc {
  typeId: number;
  typeAr: string;
  typeEn: string;
  /** The report's title: the saved name when it came from a saved row, else the type's own name. */
  title: string;
  lang: 'ar' | 'en';
  from: Date | null;
  to: Date | null;
  /** The offset the period is printed with, in minutes east of UTC (Cairo is +180 in winter). */
  offsetMinutes: number;
  tz: string;
  devices: ReportDevice[];
  columns: ReportColumn[];
  /** Set when the header needs two rows; see ReportHeaderGroup. */
  headerGroups?: ReportHeaderGroup[];
  /** A row may be shorter than the columns: its last cell then covers the columns left over. */
  rows: Cell[][];
  /**
   * A totals row printed as the table's last row, in the same cells as the columns. The reference
   * puts its totals inside the table (المجموع) rather than in a block underneath.
   */
  totals?: Cell[];
  summary: SummaryItem[];
  /** Items in the summary's leading column; absent means two pairs to a row, in order. */
  summaryColumns?: SummarySplit;
  /**
   * Draw the summary above the table instead of below it. The reference's overspeed sheet puts its
   * block above the rows, and every other type keeps it below.
   */
  summaryFirst?: boolean;
  /** A chart drawn under the table and the summary, when the type has one to show. */
  chart?: ReportChart;
  /** A line over the period, drawn in the same place: the sensor types carry this instead of bars. */
  series?: ChartSeries;
  /**
   * Set when the report cannot show figures yet because we do not store their source. The renderers
   * print the card and this line instead of an empty table, so a type is never quietly blank.
   */
  notice?: { ar: string; en: string };
  generatedAt: Date;
}

/** `21-12-2026 00:04:51`, the reference's own stamp, in the report's timezone. */
export function stamp(date: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('day')}-${get('month')}-${get('year')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

/**
 * `5ساعة45دقيقة30ثانية`, the reference's own shape: the number sits against its unit with no space,
 * the leading parts are left out when they are zero, and the seconds are always shown. The words are
 * spelled correctly here, which the reference's are not.
 */
export function duration(seconds: number, lang: 'ar' | 'en'): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (lang === 'en') return `${h > 0 ? `${h}h` : ''}${h > 0 || m > 0 ? `${m}m` : ''}${s}s`;
  // One space between parts: without it "7ساعة10دقيقة0ثانية" is a single right-to-left run and the
  // numbers jump to the wrong side of the words they belong to. The reference spaces its parts too.
  const parts: string[] = [];
  if (h > 0) parts.push(`${h}ساعة`);
  if (h > 0 || m > 0) parts.push(`${m}دقيقة`);
  parts.push(`${s}ثانية`);
  return parts.join(' ');
}

/** `2026-12-21 07:07:24`, the order the last-location report prints its time in. */
export function stampDateFirst(date: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

/**
 * A coordinate pair written the way the last-location report prints it: latitude first, no space
 * after the comma, and up to seven decimals with the trailing zeros dropped. The other reports print
 * the pair the other way round and with a space; both are the reference's own, in different files.
 */
export function mapCellLatFirst(lat: number | null, lon: number | null): Cell {
  if (lat === null || lon === null) return '—';
  const fix = (n: number) => n.toFixed(7).replace(/\.?0+$/, '');
  return { text: `${fix(lat)},${fix(lon)}`, href: `https://www.google.com/maps?q=${lat},${lon}` };
}

/**
 * `kph 116`: the reference prints the unit before the number, in every file that carries a speed.
 * The number is pinned left to right by the renderers, so the two never come apart on the page.
 */
export const speed = (kmh: number): string => `kph ${Math.round(kmh)}`;

/** `04:42:15 20-12-2026`: the clock first, which is the order the reference's table cells print. */
export function stampTimeFirst(date: Date, tz: string): string {
  const full = stamp(date, tz);
  return `${full.slice(11)} ${full.slice(0, 10)}`;
}

/** `21-12-2026`: the day on its own, for the sheets that give the date and the clock a column each. */
export function dayCell(date: Date, tz: string): string {
  return stamp(date, tz).slice(0, 10);
}

/** `00:04:51`: the clock on its own, beside its own day column. */
export function clockCell(date: Date, tz: string): string {
  return stamp(date, tz).slice(11);
}

/**
 * `26.843872 49.89689`: latitude first, one space between, no comma. The reference prints this pair in
 * its zone reports and the other way round in its movement reports; each report follows its own file.
 */
export function mapCellLatSpace(lat: number | null, lon: number | null): Cell {
  if (lat === null || lon === null) return '—';
  const fix = (n: number) => n.toFixed(6).replace(/\.?0+$/, '');
  return { text: `${fix(lat)} ${fix(lon)}`, href: `https://www.google.com/maps?q=${lat},${lon}` };
}

/** `14.27 كيلومتر` in a table cell; the summary keeps the reference's `km 14.27`. */
export const distanceCell = (metres: number, lang: 'ar' | 'en'): string =>
  `${km(metres)} ${lang === 'ar' ? 'كيلومتر' : 'km'}`;

/** Kilometres with two decimals, the way the reference prints them ("km 14.27"). */
export function km(metres: number): string {
  return (Math.max(0, metres) / 1000).toFixed(2);
}

/** The offset of a zone at an instant, in minutes east of UTC, for the `(UTC +3)` card. */
export function offsetMinutes(date: Date, tz: string): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' })
    .formatToParts(date).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+0';
  const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(name);
  if (!m) return 0;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

/** `UTC +3`, as the period card prints it. */
export function offsetLabel(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `UTC ${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}

/**
 * A coordinate cell. The reference prints the pair longitude first ("50.19068 , 26.28472") and links
 * it to a map; both renderers print the same order, and the HTML pins it left to right so an RTL
 * paragraph cannot flip it.
 */
export function mapCell(lat: number | null, lon: number | null): Cell {
  if (lat === null || lon === null) return '—';
  // Five or six decimals with the trailing zeros dropped, as the reference prints them. The pair is
  // written longitude first and pinned left to right, which is the order the reference's own flipped
  // paragraph ends up showing; writing it latitude first would print the opposite.
  const fix = (n: number) => n.toFixed(6).replace(/\.?0+$/, '');
  return { text: `${fix(lon)} , ${fix(lat)}`, href: `https://www.google.com/maps?q=${lat},${lon}` };
}

export const alertLabel = (type: string, lang: 'ar' | 'en'): string => {
  const ar: Record<string, string> = { overspeed: 'سرعة زائدة', geofence_enter: 'دخول حدود جغرافية', geofence_exit: 'خروج حدود جغرافية' };
  const en: Record<string, string> = { overspeed: 'Overspeed', geofence_enter: 'Geofence enter', geofence_exit: 'Geofence exit' };
  return (lang === 'ar' ? ar[type] : en[type]) ?? type;
};

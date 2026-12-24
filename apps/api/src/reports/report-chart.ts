/**
 * The line a sensor report draws, worked out once so both renderers draw the same one.
 *
 * The reference's fuel and temperature pages are a time axis across the period and a value axis in
 * litres or degrees, with the readings joined by a line. The geometry here is what both files draw:
 * the same points in the same box, the same tick positions and the same labels, so the HTML and the
 * PDF cannot disagree about where a reading sits.
 */

import { ChartSeries } from './report-doc';

export interface ChartGeometry {
  /** The value axis, widened a little past the readings so the line does not touch the frame. */
  min: number;
  max: number;
  line: Array<{ x: number; y: number }>;
  xTicks: Array<{ x: number; label: string }>;
  yTicks: Array<{ y: number; label: string }>;
}

const clock = (d: Date, tz: string): string => new Intl.DateTimeFormat('en-GB', {
  timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false,
}).format(d);

const day = (d: Date, tz: string): string => new Intl.DateTimeFormat('en-GB', {
  timeZone: tz, day: '2-digit', month: '2-digit',
}).format(d);

/**
 * A reading's place in the box. The period is the readings' own span: a device that sent nothing for
 * the first hour of the period starts its line at its first reading, which is the honest shape when
 * nothing was measured before it.
 */
export function chartGeometry(
  series: ChartSeries,
  box: { width: number; height: number },
  opts: { tz: string; lang: 'ar' | 'en'; ticks?: number },
): ChartGeometry | null {
  const points = [...series.points].sort((a, b) => a.at.getTime() - b.at.getTime());
  if (points.length === 0) return null;
  const ticks = opts.ticks ?? 5;
  const t0 = points[0].at.getTime();
  const t1 = points[points.length - 1].at.getTime();
  const values = points.map((p) => p.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  // A flat line would divide by zero: it is drawn across the middle of a band around its own value.
  const pad = high === low ? Math.max(1, Math.abs(high) * 0.05) : (high - low) * 0.08;
  const min = low - pad;
  const max = high + pad;
  const span = t1 - t0 || 1;

  const line = points.map((p) => ({
    x: ((p.at.getTime() - t0) / span) * box.width,
    y: box.height - ((p.value - min) / (max - min)) * box.height,
  }));

  // A period longer than a day labels its ticks with the day as well, or two days would print the
  // same clock twice and the reader could not tell which day a dip happened on.
  const multiDay = new Date(t1).getTime() - t0 > 24 * 3600 * 1000;
  const xTicks: Array<{ x: number; label: string }> = [];
  for (let i = 0; i <= ticks; i++) {
    const at = new Date(t0 + (span * i) / ticks);
    xTicks.push({ x: (box.width * i) / ticks, label: multiDay ? `${day(at, opts.tz)} ${clock(at, opts.tz)}` : clock(at, opts.tz) });
  }
  const yTicks: Array<{ y: number; label: string }> = [];
  for (let i = 0; i <= ticks; i++) {
    const value = min + ((max - min) * i) / ticks;
    yTicks.push({ y: box.height - (box.height * i) / ticks, label: `${value.toFixed(1)} ${series.unit}`.trim() });
  }
  return { min, max, line, xTicks, yTicks };
}

/** The polyline as one string, for an SVG renderer. */
export function svgPath(geometry: ChartGeometry): string {
  return geometry.line.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
}

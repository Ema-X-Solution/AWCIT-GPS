/**
 * The three windows the summary cards are read over, and the buckets a distance chart is drawn in.
 *
 * The arithmetic is done on the account's own clock, not the server's: «اليوم» is the day that has
 * started where the fleet is, so a card counted at 01:00 in Riyadh does not answer for yesterday in
 * UTC. Every function here is pure, so the boundaries can be tested without a database.
 */
export type OverviewPeriod = 'day' | 'week' | 'month';

export const OVERVIEW_PERIODS: OverviewPeriod[] = ['day', 'week', 'month'];

export function isOverviewPeriod(value: unknown): value is OverviewPeriod {
  return value === 'day' || value === 'week' || value === 'month';
}

/** How far a clock in `tz` is ahead of UTC at that instant, in milliseconds. */
export function zoneOffsetMs(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  return asUtc - at.getTime();
}

/** Midnight where the fleet is, as an instant. */
export function startOfDayInZone(at: Date, tz: string): Date {
  const offset = zoneOffsetMs(at, tz);
  const local = new Date(at.getTime() + offset);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - offset);
}

export interface OverviewBucket {
  /** The instant the bucket starts, ISO. The screen formats it; the api never sends a label. */
  start: string;
  /** The instant it ends, ISO. */
  end: string;
}

export interface OverviewWindow {
  from: Date;
  to: Date;
  /** 'hour' for a single day, 'day' for a week or a month. */
  unit: 'hour' | 'day';
  buckets: OverviewBucket[];
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * The window a card counts over: today so far (hour by hour), the last seven days, or the last
 * thirty. The window always ends at the next boundary, so "today" includes the rest of today and a
 * trip that starts in ten minutes is counted when it happens rather than tomorrow.
 */
export function overviewWindow(period: OverviewPeriod, now: Date, tz: string): OverviewWindow {
  const today = startOfDayInZone(now, tz);
  if (period === 'day') {
    const from = today;
    const to = new Date(today.getTime() + DAY_MS);
    const buckets: OverviewBucket[] = [];
    for (let i = 0; i < 24; i += 1) {
      const start = new Date(from.getTime() + i * HOUR_MS);
      buckets.push({ start: start.toISOString(), end: new Date(start.getTime() + HOUR_MS).toISOString() });
    }
    return { from, to, unit: 'hour', buckets };
  }
  const days = period === 'week' ? 7 : 30;
  const from = new Date(today.getTime() - (days - 1) * DAY_MS);
  const to = new Date(today.getTime() + DAY_MS);
  const buckets: OverviewBucket[] = [];
  for (let i = 0; i < days; i += 1) {
    const start = new Date(from.getTime() + i * DAY_MS);
    buckets.push({ start: start.toISOString(), end: new Date(start.getTime() + DAY_MS).toISOString() });
  }
  return { from, to, unit: 'day', buckets };
}

/** The bucket a trip falls in, keyed the same way the window's own buckets are keyed. */
export function bucketKey(at: Date, tz: string, unit: 'hour' | 'day'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const day = `${get('year')}-${get('month')}-${get('day')}`;
  return unit === 'day' ? day : `${day}T${get('hour')}`;
}

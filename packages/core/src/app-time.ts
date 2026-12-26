/**
 * The one timezone the platform runs on.
 *
 * The fleet and the client are in Riyadh, and so is every reading the screens show: a movement at
 * 14:05 in Riyadh reads 14:05 in the office, on a phone that still thinks it is in Cairo, and on a
 * share link opened abroad. Riyadh is UTC+3 all year with no daylight saving, so the offset never
 * moves; the zone name is still what is stored, because a name survives a policy change and an
 * offset does not.
 *
 * The data stays UTC - every time column is a timestamptz - so this is only how an instant is read
 * and how a wall-clock time the operator typed is turned into an instant. It lives in core so the
 * api, the ingest and the web cannot drift into three different answers.
 */
export const APP_TIME_ZONE = 'Asia/Riyadh';

/** The calendar date an instant falls on in Riyadh, as year/month/day. */
function platformDateParts(date: Date): { year: number; month: number; day: number } {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
  const parts: Record<string, string> = {};
  for (const part of fmt.formatToParts(date)) parts[part.type] = part.value;
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}

/**
 * The day an instant falls on in Riyadh, as a date at UTC midnight.
 *
 * This is the shape a `date` column carries (the SIM expiry, for one), so a day and a date column can
 * be compared directly. Reading it from UTC instead put the platform's "today" three hours behind the
 * operator's: between midnight and 03:00 in Riyadh, an expiry dated today still counted as tomorrow.
 */
export function platformDay(now: Date): Date {
  const p = platformDateParts(now);
  return new Date(Date.UTC(p.year, p.month - 1, p.day));
}

/** The day an instant falls on in Riyadh as `YYYY-MM-DD`. */
export function platformDayKey(now: Date): string {
  const p = platformDateParts(now);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** A wall-clock string the operator typed: `YYYY-MM-DD`, `YYYY-MM-DD HH:mm`, with seconds optional. */
const WALL_CLOCK = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

/** How far the platform's clock is from UTC at a given instant, in milliseconds. */
function platformOffsetAt(date: Date): number {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: APP_TIME_ZONE, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const parts: Record<string, string> = {};
  for (const part of fmt.formatToParts(date)) parts[part.type] = part.value;
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day),
    Number(parts.hour) % 24, Number(parts.minute), Number(parts.second));
  return asUtc - date.getTime();
}

/**
 * A time the operator typed, read as the platform's clock.
 *
 * A string that carries a zone is taken as it is. A wall-clock string without one is the operator's
 * own clock, which is Riyadh's - not the clock of the process that happens to parse it. Reading it
 * with `new Date(text)` would put the same import three hours apart on a server in Cairo and a
 * server in Riyadh, and nothing in the stored row would say which one it was.
 *
 * The offset is applied twice so that a zone with a daylight-saving change still lands right: the
 * first pass finds the offset near the moment, the second at the moment itself.
 */
export function platformTime(text: string): Date | null {
  const value = text.trim();
  if (!value) return null;
  const match = WALL_CLOCK.exec(value);
  if (!match) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const [, year, month, day, hour = '0', minute = '0', second = '0'] = match;
  const asUtc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
  const first = new Date(asUtc - platformOffsetAt(new Date(asUtc)));
  return new Date(asUtc - platformOffsetAt(first));
}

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

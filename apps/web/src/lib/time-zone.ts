/**
 * The one timezone the screens show, whatever the device is set to.
 *
 * The platform is operated from Riyadh: a movement at 14:05 in Riyadh reads 14:05 on every screen, in
 * the office, on a phone that still thinks it is in Cairo, and on a share link opened abroad. Until
 * this file existed every time went through the browser's own zone, so the same movement carried two
 * different clock times for two people looking at it.
 *
 * The data stays UTC (every column is a timestamptz); this is the reading of it, and only the reading.
 */
// The browser entry, never the barrel: the barrel carries node:crypto and breaks the page bundle.
import { APP_TIME_ZONE } from '@awcit/core/browser';

export { APP_TIME_ZONE };

const partsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: APP_TIME_ZONE,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});

export interface ZoneParts {
  year: number; month: number; day: number; hour: number; minute: number; second: number;
}

/** The wall clock in Riyadh for an instant: 2026-12-26T11:05:00Z reads as 14:05 there. */
export function zoneParts(date: Date): ZoneParts {
  const parts = partsFormatter.formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  // en-GB prints midnight as 24 in some engines; a day starts at 00.
  return {
    year: get('year'), month: get('month'), day: get('day'),
    hour: get('hour') % 24, minute: get('minute'), second: get('second'),
  };
}

/**
 * The instant a Riyadh wall clock names. The operator types 25-12-2026 00:00 meaning midnight in
 * Riyadh, not midnight where the laptop happens to be standing.
 */
export function fromZone(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): Date {
  // Riyadh is UTC+3 all year, with no daylight saving, so the offset is a constant.
  return new Date(Date.UTC(year, month - 1, day, hour - 3, minute, second));
}

const pad = (n: number) => String(n).padStart(2, '0');

/** dd-mm-yyyy in Riyadh. */
export function zoneDateText(date: Date): string {
  const p = zoneParts(date);
  return `${pad(p.day)}-${pad(p.month)}-${p.year}`;
}

/** hh:mm in Riyadh. */
export function zoneTimeText(date: Date): string {
  const p = zoneParts(date);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/**
 * hh:mm:ss in Riyadh, the clock the history cards and the timeline print.
 *
 * The four history components each carried their own copy of this built on `getHours()`, so the day
 * the panel's field was fixed the cards still read the device's clock: the same reading showed 23:08
 * on a phone in Cairo and 00:08 in the office, next to a date that came from the same wrong clock.
 */
export function zoneClock(date: Date): string {
  const p = zoneParts(date);
  return `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

/** yyyy-mm-dd hh:mm:ss in Riyadh, the dock's own stamp shape. */
export function zoneDayStamp(date: Date): string {
  const p = zoneParts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

/** dd-mm-yyyy hh:mm:ss in Riyadh, left to right in latin digits for a table column. */
export function zoneStamp(date: Date): string {
  const p = zoneParts(date);
  return `${pad(p.day)}-${pad(p.month)}-${p.year} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

/** yyyy-mm-dd in Riyadh: a calendar date, for a date input or a query parameter. */
export function zoneDayKey(date: Date): string {
  const p = zoneParts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

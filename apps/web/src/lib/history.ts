import { api } from './api';
import { fromZone, zoneParts } from './time-zone';

/**
 * A vehicle's day as records, as the api cuts them.
 *
 * The screen does not re-derive any of this: the segmentation, the station numbers and the totals all
 * come from `GET /vehicles/:id/history`, so the map pins, the cards and the dock can never disagree
 * about which record is which.
 */
export type SegmentKind = 'start' | 'driving' | 'parking' | 'end';

export interface HistorySegment {
  /** The station number: the same number on the card's timeline badge and on the map pin. */
  index: number;
  kind: SegmentKind;
  /** Epoch milliseconds. */
  startedAt: number;
  endedAt: number;
  start: { lat: number; lon: number };
  end: { lat: number; lon: number };
  distanceM: number;
  maxSpeedKmh: number;
  movingSec: number;
  stoppedSec: number;
  points: number;
}

export interface HistoryPoint {
  ts: number;
  lat: number;
  lon: number;
  speedKmh: number;
  /** Metres above sea level, as the device reported it on that reading. */
  altitude: number;
  valid: boolean;
  /** The device's own odometer on that reading, when it reported one. */
  odometerM?: number | null;
}

export interface HistoryTotals {
  distanceM: number;
  maxSpeedKmh: number;
  movingSec: number;
  stoppedSec: number;
  points: number;
  firstAt: number | null;
  lastAt: number | null;
}

/**
 * One alert the day raised.
 *
 * The screen lists it as its own card after the record whose time holds it, and marks it on the map
 * where it fired. The text is the alert's own `message`, written when it fired - not the rule's
 * current name - so renaming a rule never rewrites a day that already happened.
 */
export interface HistoryEvent {
  id: string;
  /** The rule type that raised it, as the api stores it. */
  type: string;
  message: string;
  /** ISO timestamp, the moment it fired. */
  occurredAt: string;
  /** Where it fired. Null when the alert carries no fix: the card still shows, the map has no pin. */
  lat: number | null;
  lon: number | null;
  /** The vehicle's speed when it fired, in km/h. */
  speedKmh: number | null;
}

export interface HistoryDay {
  vehicleId: string;
  vehicleName: string;
  from: string;
  to: string;
  stopSec: number;
  includeInvalid: boolean;
  segments: HistorySegment[];
  route: HistoryPoint[];
  totals: HistoryTotals;
  /** The day's alerts, in the order they fired. */
  events: HistoryEvent[];
  /** True when the day held more events than one answer returns. */
  eventsTruncated: boolean;
}

/** One request for one vehicle's range. `stopSec` is the screen's own stop threshold. */
export function fetchHistory(vehicleId: string, from: Date, to: Date, stopSec: number, includeInvalid: boolean): Promise<HistoryDay> {
  const query = new URLSearchParams({ from: from.toISOString(), to: to.toISOString(), stopSec: String(stopSec) });
  if (includeInvalid) query.set('invalid', '1');
  return api<HistoryDay>(`/vehicles/${vehicleId}/history?${query.toString()}`);
}

/** The eight presets the platform's history screen offers, as a range around a chosen day. */
export type PresetKey = 'today' | 'yesterday' | 'twoDays' | 'threeDays' | 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth';

/** Midnight to midnight for the preset, in the browser's own timezone. */
export function presetRange(preset: PresetKey, now = new Date()): { from: Date; to: Date } {
  // The presets are days in the platform's own zone: «اليوم» is today in Riyadh, from its midnight to
  // its 23:59, whatever the device's clock is set to.
  const today = zoneParts(now);
  const shift = (n: number) => {
    const d = new Date(Date.UTC(today.year, today.month - 1, today.day - n));
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
  };
  const dayStart = (d: { year: number; month: number; day: number }) => fromZone(d.year, d.month, d.day, 0, 0);
  const dayEnd = (d: { year: number; month: number; day: number }) => fromZone(d.year, d.month, d.day, 23, 59, 59);
  const daysAgo = (n: number) => shift(n);
  // The week starts on Sunday here, the way the client's own week does.
  const weekStart = (d: { year: number; month: number; day: number }) => {
    const weekday = new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
    return shift(0) && (() => {
      const back = new Date(Date.UTC(d.year, d.month - 1, d.day - weekday));
      return { year: back.getUTCFullYear(), month: back.getUTCMonth() + 1, day: back.getUTCDate() };
    })();
  };
  switch (preset) {
    case 'today': return { from: dayStart(today), to: dayEnd(today) };
    case 'yesterday': return { from: dayStart(daysAgo(1)), to: dayEnd(daysAgo(1)) };
    // «آخر يومين» and «آخر 3 أيام» reach back from today: two (three) midnights ago to the end of today.
    case 'twoDays': return { from: dayStart(daysAgo(2)), to: dayEnd(today) };
    case 'threeDays': return { from: dayStart(daysAgo(3)), to: dayEnd(today) };
    case 'thisWeek': return { from: dayStart(weekStart(today)), to: dayEnd(today) };
    case 'lastWeek': {
      const sunday = weekStart(today);
      const lastSunday = new Date(Date.UTC(sunday.year, sunday.month - 1, sunday.day - 7));
      const from = { year: lastSunday.getUTCFullYear(), month: lastSunday.getUTCMonth() + 1, day: lastSunday.getUTCDate() };
      const lastSaturday = new Date(Date.UTC(from.year, from.month - 1, from.day + 6));
      const to = { year: lastSaturday.getUTCFullYear(), month: lastSaturday.getUTCMonth() + 1, day: lastSaturday.getUTCDate() };
      return { from: dayStart(from), to: dayEnd(to) };
    }
    case 'thisMonth': return { from: fromZone(today.year, today.month, 1, 0, 0), to: dayEnd(today) };
    case 'lastMonth': {
      const first = new Date(Date.UTC(today.year, today.month - 2, 1));
      const last = new Date(Date.UTC(today.year, today.month - 1, 0));
      return {
        from: fromZone(first.getUTCFullYear(), first.getUTCMonth() + 1, first.getUTCDate(), 0, 0),
        to: fromZone(last.getUTCFullYear(), last.getUTCMonth() + 1, last.getUTCDate(), 23, 59, 59),
      };
    }
    default: return { from: dayStart(today), to: dayEnd(today) };
  }
}

function endOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

function startOfWeek(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay());
}

import { api } from './api';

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
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = (n: number) => new Date(start.getTime() - n * 86_400_000);
  const at = (d: Date, h: number, m: number, s = 0, ms = 0) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, s, ms);
  switch (preset) {
    case 'today': return { from: at(start, 0, 0), to: endOfDay(start) };
    case 'yesterday': return { from: at(days(1), 0, 0), to: endOfDay(days(1)) };
    // «آخر يومين» and «آخر 3 أيام» reach back from today: two (three) midnights ago to the end of today.
    case 'twoDays': return { from: at(days(2), 0, 0), to: endOfDay(start) };
    case 'threeDays': return { from: at(days(3), 0, 0), to: endOfDay(start) };
    // The week starts on Sunday here, the way the client's own week does.
    case 'thisWeek': return { from: at(startOfWeek(start), 0, 0), to: endOfDay(start) };
    case 'lastWeek': {
      const lastSunday = new Date(startOfWeek(start).getTime() - 7 * 86_400_000);
      return { from: at(lastSunday, 0, 0), to: endOfDay(new Date(lastSunday.getTime() + 6 * 86_400_000)) };
    }
    case 'thisMonth': return { from: new Date(now.getFullYear(), now.getMonth(), 1, 0, 0), to: endOfDay(start) };
    case 'lastMonth': return {
      from: new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0),
      to: endOfDay(new Date(now.getFullYear(), now.getMonth(), 0)),
    };
    default: return { from: at(start, 0, 0), to: endOfDay(start) };
  }
}

function endOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

function startOfWeek(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay());
}

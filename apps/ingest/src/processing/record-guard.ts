import { NormalizedPosition } from '@awcit/core';

/** How far ahead of the server clock a record may be before it is treated as bad device time. */
export const FUTURE_TOLERANCE_MS = 5 * 60_000;
/** Nothing on the road goes faster than this; a bigger reading is a decode or GPS error. */
export const MAX_SPEED_KMH = 300;

/**
 * A record is stored only when its time, position and speed are inside the ranges a real device can
 * produce.
 *
 * The future bound is the important one: a vehicle's marker only ever moves to a record newer than
 * the stored one, so a single record dated in the future freezes that vehicle at one place until
 * real time catches up with it.
 *
 * There is deliberately no lower bound. An old record cannot move the marker (the state update only
 * accepts newer), and a device that was offline for weeks is still the history it should keep.
 */
export function isSaneRecord(r: NormalizedPosition, now: number = Date.now()): boolean {
  const ts = r.timestamp.getTime();
  if (!Number.isFinite(ts)) return false;
  if (ts > now + FUTURE_TOLERANCE_MS) return false;
  if (!Number.isFinite(r.latitude) || r.latitude < -90 || r.latitude > 90) return false;
  if (!Number.isFinite(r.longitude) || r.longitude < -180 || r.longitude > 180) return false;
  if (!Number.isFinite(r.speedKmh) || r.speedKmh < 0 || r.speedKmh > MAX_SPEED_KMH) return false;
  return true;
}

/** Splits a packet's records into the ones worth storing and the count that was dropped. */
export function sanitizeRecords(records: NormalizedPosition[], now: number = Date.now()): { kept: NormalizedPosition[]; dropped: number } {
  const kept = records.filter((r) => isSaneRecord(r, now));
  return { kept, dropped: records.length - kept.length };
}

/**
 * How many of a packet's records were refused because the device's own clock is ahead of ours.
 *
 * Separated from the other reasons a record is refused because the action differs: a bad latitude or
 * an impossible speed is a decode or an antenna problem, while a clock in the future is corrected on
 * the device and needs a screen that names it. Counted with the same tolerance as the refusal itself,
 * so the two can never disagree about a record.
 */
export function futureTimeRejections(records: NormalizedPosition[], now: number = Date.now()): number {
  return records.filter((r) => {
    const ts = r.timestamp.getTime();
    return Number.isFinite(ts) && ts > now + FUTURE_TOLERANCE_MS;
  }).length;
}

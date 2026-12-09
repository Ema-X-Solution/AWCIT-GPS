import { distanceMeters } from '@awcit/core';
import { Rules, rules as defaultRules } from './rules.config';

export interface Point {
  ts: number; lat: number; lon: number; speedKmh: number; ignition: boolean | null;
  /** Average of the last few readings, used when the vehicle validates movement by average speed. */
  avgSpeedKmh?: number;
}

export interface OpenTrip {
  startedAt: number; startLat: number; startLon: number;
  distanceM: number; maxSpeedKmh: number;
  lastMovingAt: number; endLat: number; endLon: number;
}

export interface TripState {
  trip: OpenTrip | null;
  /** First point of a movement streak that has not lasted long enough yet. */
  pending: Point | null;
  prev: Point | null;
}

export type TripEvent = { kind: 'ended'; trip: OpenTrip } | { kind: 'started'; trip: OpenTrip };

export const emptyTripState = (): TripState => ({ trip: null, pending: null, prev: null });

/**
 * Feeds one valid GPS point (in time order) into the trip state machine.
 * Pure: returns the new state and what happened. Points older than the last one are ignored.
 */
export function advanceTrip(state: TripState, p: Point, rules: Rules = defaultRules): { state: TripState; events: TripEvent[] } {
  if (state.prev && p.ts <= state.prev.ts) return { state, events: [] };
  const events: TripEvent[] = [];
  const moving = isMoving(p, rules);
  let { trip, pending } = state;

  if (!trip) {
    if (moving) pending = pending ?? p; else pending = null;
    const streakLongEnough = pending && p.ts - pending.ts >= rules.tripStartAfterMs;
    if (streakLongEnough && pending) {
      trip = { startedAt: pending.ts, startLat: pending.lat, startLon: pending.lon, distanceM: 0, maxSpeedKmh: pending.speedKmh,
        lastMovingAt: pending.ts, endLat: pending.lat, endLon: pending.lon };
      // Count the distance travelled since the streak began.
      trip = addPoint(trip, pending, p, moving);
      events.push({ kind: 'started', trip });
      pending = null;
    }
  } else if (!moving && p.ts - trip.lastMovingAt > rules.tripEndAfterStopMs) {
    events.push({ kind: 'ended', trip });
    return { state: { trip: null, pending: null, prev: p }, events };
  } else {
    trip = addPoint(trip, state.prev ?? p, p, moving);
  }
  return { state: { trip, pending, prev: p }, events };
}

/** The vehicle is moving by its own rule: the ignition bit when the vehicle asks for it, else speed. */
function isMoving(p: Point, rules: Rules): boolean {
  if (rules.movingByIgnition && p.ignition !== null) return p.ignition;
  const speed = rules.validByAvgSpeed && typeof p.avgSpeedKmh === 'number' ? p.avgSpeedKmh : p.speedKmh;
  return speed > rules.movingSpeedKmh;
}

function addPoint(trip: OpenTrip, from: Point, p: Point, moving: boolean): OpenTrip {
  const step = distanceMeters(from.lat, from.lon, p.lat, p.lon);
  // Tiny jumps while parked are GPS noise, so only count distance while moving.
  const next: OpenTrip = { ...trip, maxSpeedKmh: Math.max(trip.maxSpeedKmh, p.speedKmh) };
  if (moving) {
    next.distanceM += step;
    next.lastMovingAt = p.ts;
    next.endLat = p.lat;
    next.endLon = p.lon;
  }
  return next;
}

import { distanceMeters } from '@awcit/core';

/**
 * One valid reading, already reduced to what segmentation needs. `moving` is decided by the caller,
 * because it is the vehicle's own rule (its ignition bit or its own minimum move speed), not a
 * constant of this module.
 */
export interface HistoryPoint {
  /** Epoch milliseconds. */
  ts: number;
  lat: number;
  lon: number;
  speedKmh: number;
  moving: boolean;
}

export type SegmentKind = 'start' | 'driving' | 'parking' | 'end';

/** One record of the day, as the screen lists it. `index` is the station number on the map. */
export interface HistorySegment {
  index: number;
  kind: SegmentKind;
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

export interface HistoryTotals {
  distanceM: number;
  maxSpeedKmh: number;
  movingSec: number;
  stoppedSec: number;
  points: number;
  firstAt: number | null;
  lastAt: number | null;
}

const ZERO: HistoryTotals = { distanceM: 0, maxSpeedKmh: 0, movingSec: 0, stoppedSec: 0, points: 0, firstAt: null, lastAt: null };

/** A run of consecutive points in the same state. */
interface Run { moving: boolean; from: number; to: number }

/**
 * The day as records: the first fix, then every driving and parking stretch, then the last fix.
 *
 * A stretch of standing still only becomes a parking record when it lasts the threshold the caller
 * asked for (Injaz's default is three minutes); anything shorter is a red light inside a driving
 * record, not a stop. Distance is only counted while moving, so a parked vehicle's GPS noise never
 * grows the route, and the time between two readings belongs to the earlier one's state.
 */
export function segmentHistory(points: HistoryPoint[], stopSec: number): { segments: HistorySegment[]; totals: HistoryTotals } {
  if (points.length === 0) return { segments: [], totals: ZERO };

  let distanceM = 0;
  let maxSpeedKmh = 0;
  let movingSec = 0;
  let stoppedSec = 0;
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    if (p.speedKmh > maxSpeedKmh) maxSpeedKmh = p.speedKmh;
    if (i === 0) continue;
    const prev = points[i - 1];
    const dt = Math.max(0, (p.ts - prev.ts) / 1000);
    if (prev.moving) {
      movingSec += dt;
      distanceM += distanceMeters(prev.lat, prev.lon, p.lat, p.lon);
    } else {
      stoppedSec += dt;
    }
  }

  const runs: Run[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const last = runs[runs.length - 1];
    if (last && last.moving === points[i].moving) last.to = i;
    else runs.push({ moving: points[i].moving, from: i, to: i });
  }

  const first = points[0];
  const last = points[points.length - 1];
  const segments: HistorySegment[] = [{
    index: 0, kind: 'start', startedAt: first.ts, endedAt: first.ts,
    start: { lat: first.lat, lon: first.lon }, end: { lat: first.lat, lon: first.lon },
    distanceM: 0, maxSpeedKmh: 0, movingSec: 0, stoppedSec: 0, points: 1,
  }];

  for (const run of runs) {
    const from = points[run.from];
    const to = points[run.to];
    const seconds = Math.max(0, Math.round((to.ts - from.ts) / 1000));
    // A short standstill is part of the drive it happened in.
    if (!run.moving && seconds < stopSec) continue;
    let runDistance = 0;
    let runMax = 0;
    for (let i = run.from; i <= run.to; i += 1) {
      const p = points[i];
      if (p.speedKmh > runMax) runMax = p.speedKmh;
      if (i > run.from && run.moving) {
        const prev = points[i - 1];
        runDistance += distanceMeters(prev.lat, prev.lon, p.lat, p.lon);
      }
    }
    segments.push({
      index: segments.length,
      kind: run.moving ? 'driving' : 'parking',
      startedAt: from.ts,
      endedAt: to.ts,
      start: { lat: from.lat, lon: from.lon },
      end: { lat: to.lat, lon: to.lon },
      distanceM: Math.round(runDistance),
      maxSpeedKmh: runMax,
      movingSec: run.moving ? seconds : 0,
      stoppedSec: run.moving ? 0 : seconds,
      points: run.to - run.from + 1,
    });
  }

  segments.push({
    index: segments.length, kind: 'end', startedAt: last.ts, endedAt: last.ts,
    start: { lat: last.lat, lon: last.lon }, end: { lat: last.lat, lon: last.lon },
    distanceM: 0, maxSpeedKmh: 0, movingSec: 0, stoppedSec: 0, points: 1,
  });

  return {
    segments,
    totals: {
      distanceM: Math.round(distanceM), maxSpeedKmh,
      movingSec: Math.round(movingSec), stoppedSec: Math.round(stoppedSec),
      points: points.length, firstAt: first.ts, lastAt: last.ts,
    },
  };
}

import { Trip } from './types';

export const tripEnd = (t: Trip): string | null => t.endedAt ?? t.lastMovingAt;
export const km = (m: number): string => (m / 1000).toFixed(1);

export function durationMinutes(t: Trip): number {
  const end = tripEnd(t);
  return end ? Math.max(1, Math.round((new Date(end).getTime() - new Date(t.startedAt).getTime()) / 60000)) : 0;
}

/**
 * Start and end of a calendar day in the browser's timezone, as ISO strings.
 * The end is the next day's midnight minus 1 ms, not "start + 24 hours": on the day the clocks move
 * those differ by an hour. Egypt moves on 2026-04-24 at 00:00, and the sum used to run the day to
 * 00:59:59 of the 25th, pulling an hour of the next day into the report.
 */
export function dayRange(date: string): { from: string; to: string } {
  const [y, m, d] = date.split('-').map(Number);
  const from = new Date(y, (m || 1) - 1, d || 1);
  if (isNaN(from.getTime())) {
    const fallback = new Date(date);
    return { from: fallback.toISOString(), to: fallback.toISOString() };
  }
  const nextMidnight = new Date(y, (m || 1) - 1, (d || 1) + 1);
  return { from: from.toISOString(), to: new Date(nextMidnight.getTime() - 1).toISOString() };
}

export const REPLAY_SPEEDS = [1, 2, 4, 8] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];
const BASE_STEP_MS = 120;
/** Time between two replay points at the chosen speed (1x is the base pace). */
export const replayStepMs = (speed: ReplaySpeed): number => BASE_STEP_MS / speed;

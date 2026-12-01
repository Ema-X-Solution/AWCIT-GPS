import { Trip } from './types';

export const tripEnd = (t: Trip): string | null => t.endedAt ?? t.lastMovingAt;
export const km = (m: number): string => (m / 1000).toFixed(1);

export function durationMinutes(t: Trip): number {
  const end = tripEnd(t);
  return end ? Math.max(1, Math.round((new Date(end).getTime() - new Date(t.startedAt).getTime()) / 60000)) : 0;
}

/** Start and end of a calendar day in the browser's timezone, as ISO strings. */
export function dayRange(date: string): { from: string; to: string } {
  const from = new Date(`${date}T00:00:00`);
  const to = new Date(from.getTime() + 24 * 3600 * 1000 - 1);
  return { from: from.toISOString(), to: to.toISOString() };
}

export const REPLAY_SPEEDS = [1, 2, 4, 8] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];
const BASE_STEP_MS = 120;
/** Time between two replay points at the chosen speed (1x is the base pace). */
export const replayStepMs = (speed: ReplaySpeed): number => BASE_STEP_MS / speed;

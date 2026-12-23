/**
 * When a scheduled command is next due.
 *
 * Kept pure and outside the service: a recurrence rule is arithmetic, and arithmetic is the part of
 * scheduling that a wrong answer ruins silently (a daily command that runs twice, or a monthly one that
 * drifts a day every month).
 */

export const RECURRENCES = ['once', 'daily', 'weekly', 'monthly'] as const;
export type Recurrence = (typeof RECURRENCES)[number];

/** The statuses a scheduled command can be in, as the schedule table shows them. */
export const SCHEDULE_STATUSES = ['pending', 'running', 'sent', 'failed', 'cancelled'] as const;
export type ScheduleStatus = (typeof SCHEDULE_STATUSES)[number];

/**
 * The next time a repeating schedule is due, counted from the time it ran.
 *
 * Monthly is the awkward one: 31 January plus a month is not 31 February. The day is clamped to the last
 * day of the target month, which is what a person means by "every month on the 31st" - it runs on the
 * 28th (or 29th) in February and returns to the 31st in March, because the count always starts from the
 * stored time rather than from the clamped one.
 */
export function nextRunAt(from: Date, recurrence: Recurrence): Date | null {
  if (recurrence === 'once') return null;
  const next = new Date(from.getTime());
  if (recurrence === 'daily') {
    next.setDate(next.getDate() + 1);
    return next;
  }
  if (recurrence === 'weekly') {
    next.setDate(next.getDate() + 7);
    return next;
  }
  const day = next.getDate();
  next.setDate(1);
  next.setMonth(next.getMonth() + 1);
  const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(day, lastDay));
  return next;
}

/** True when a schedule that ran is due again at all. */
export function repeats(recurrence: string): boolean {
  return recurrence !== 'once';
}

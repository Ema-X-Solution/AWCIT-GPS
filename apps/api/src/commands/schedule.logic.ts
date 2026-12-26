/**
 * When a scheduled command is next due.
 *
 * Kept pure and outside the service: a recurrence rule is arithmetic, and arithmetic is the part of
 * scheduling that a wrong answer ruins silently (a daily command that runs twice, a monthly one that
 * drifts a day every month, an hourly one that fires at :00 instead of :15).
 *
 * The five rules are the reference's own five, in its order:
 *   exact   - «الوقت بالضبط»: one date and one time, sent once.
 *   hourly  - «باستمرار»: no date and no start time, only a minute of the hour - every hour at that
 *             minute, for good.
 *   daily   - «يوميًا»: one time of day.
 *   weekly  - «أسبوعيًا»: a set of weekdays, each with its own time.
 *   monthly - «شهريًا»: a day of the month and one time of day.
 *
 * A plan is wall-clock time on the operator's clock, so every rule is computed in the zone saved with it:
 * a command meant for 08:00 in Riyadh must not fire at 08:00 UTC, and the api runs on UTC.
 */

export const RECURRENCES = ['exact', 'hourly', 'daily', 'weekly', 'monthly'] as const;
export type Recurrence = (typeof RECURRENCES)[number];

/** The statuses a scheduled command can be in, as the schedule table shows them. */
export const SCHEDULE_STATUSES = ['pending', 'running', 'sent', 'failed', 'cancelled'] as const;
export type ScheduleStatus = (typeof SCHEDULE_STATUSES)[number];

/** The time block a recurrence carries. Only the fields its rule uses are read. */
export interface SchedulePlan {
  /** hourly: the minute of the hour, 1-59. */
  minute?: number;
  /** daily and monthly: `HH:MM` on the operator's clock. */
  time?: string;
  /** monthly: the day of the month, 1-31, clamped to the month's length. */
  day?: number;
  /** weekly: the weekdays and the time each one fires at. 0 = Sunday. */
  days?: Array<{ day: number; time: string }>;
}

/** The schedule fields a due time is computed from. */
export interface ScheduleRule {
  recurrence: string;
  plan?: SchedulePlan | null;
  /** The zone the plan was written in. Absent on rows saved before zones existed: they ran on UTC. */
  timezone?: string | null;
}

interface Parts { y: number; mo: number; d: number; h: number; mi: number }

/** The wall-clock parts of an instant in a zone. */
export function partsIn(date: Date, timeZone: string): Parts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const p: Record<string, string> = {};
  for (const part of fmt.formatToParts(date)) p[part.type] = part.value;
  return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), h: Number(p.hour) % 24, mi: Number(p.minute) };
}

/**
 * The instant a set of wall-clock parts means in a zone. Two passes: the first reads the zone's offset at
 * the wrong instant (the parts read as if they were UTC), the second corrects with the offset the zone
 * actually has at the answer. Around a DST change the second pass is what lands on the right hour.
 */
export function instantOf(parts: Parts, timeZone: string): Date {
  const asUtc = Date.UTC(parts.y, parts.mo - 1, parts.d, parts.h, parts.mi, 0, 0);
  const seen = partsIn(new Date(asUtc), timeZone);
  const seenAsUtc = Date.UTC(seen.y, seen.mo - 1, seen.d, seen.h, seen.mi, 0, 0);
  return new Date(asUtc + (asUtc - seenAsUtc));
}

/** `HH:MM` as parts, or null when it is not a time. */
export function parseTime(time: string | undefined | null): { h: number; mi: number } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((time ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]); const mi = Number(m[2]);
  if (h < 0 || h > 23 || mi < 0 || mi > 59) return null;
  return { h, mi };
}

/** How many days the month `mo` (1-based) of `y` has. */
function daysInMonth(y: number, mo: number): number {
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

/** The next local day at `h:mi` strictly after `after`, in the zone. */
function nextDaily(after: Date, h: number, mi: number, tz: string): Date {
  const now = partsIn(after, tz);
  const today = instantOf({ ...now, h, mi }, tz);
  if (today.getTime() > after.getTime()) return today;
  const next = new Date(Date.UTC(now.y, now.mo - 1, now.d + 1));
  return instantOf({ y: next.getUTCFullYear(), mo: next.getUTCMonth() + 1, d: next.getUTCDate(), h, mi }, tz);
}

/**
 * The next time this schedule is due, strictly after `after`.
 *
 * Null means it never comes back: only `exact` (and the old `once` rows) end after their one run.
 */
export function nextRunFor(rule: ScheduleRule, after: Date, fallbackTimeZone = 'UTC'): Date | null {
  const tz = rule.timezone || fallbackTimeZone;
  const plan = rule.plan ?? {};
  switch (rule.recurrence) {
    case 'exact':
    case 'once':
      return null;

    case 'hourly': {
      // Every hour at the same minute, forever: the minute the operator picked is the whole rule.
      const minute = Number.isInteger(plan.minute) ? Number(plan.minute) : 0;
      const now = partsIn(after, tz);
      const thisHour = instantOf({ ...now, mi: minute }, tz);
      if (thisHour.getTime() > after.getTime()) return thisHour;
      const nextHour = new Date(Date.UTC(now.y, now.mo - 1, now.d, now.h + 1));
      return instantOf({
        y: nextHour.getUTCFullYear(), mo: nextHour.getUTCMonth() + 1, d: nextHour.getUTCDate(),
        h: nextHour.getUTCHours(), mi: minute,
      }, tz);
    }

    case 'daily': {
      const time = parseTime(plan.time) ?? { h: 0, mi: 0 };
      return nextDaily(after, time.h, time.mi, tz);
    }

    case 'weekly': {
      // A weekday set: the soonest of the next seven days the operator ticked, at that day's own time.
      const days = (plan.days ?? []).filter((d) => Number.isInteger(d.day) && parseTime(d.time));
      if (days.length === 0) return null;
      const now = partsIn(after, tz);
      for (let step = 0; step <= 7; step++) {
        const date = new Date(Date.UTC(now.y, now.mo - 1, now.d + step));
        let best: Date | null = null;
        for (const entry of days) {
          if (entry.day !== date.getUTCDay()) continue;
          const time = parseTime(entry.time)!;
          const at = instantOf({
            y: date.getUTCFullYear(), mo: date.getUTCMonth() + 1, d: date.getUTCDate(), h: time.h, mi: time.mi,
          }, tz);
          if (at.getTime() > after.getTime() && (!best || at.getTime() < best.getTime())) best = at;
        }
        if (best) return best;
      }
      return null;
    }

    case 'monthly': {
      // The day is clamped to the month's length, and the count always starts from the stored day, so a
      // schedule on the 31st runs on the 28th in February and returns to the 31st in March.
      const time = parseTime(plan.time) ?? { h: 0, mi: 0 };
      const day = Number.isInteger(plan.day) ? Number(plan.day) : 1;
      const now = partsIn(after, tz);
      const thisMonth = instantOf({ y: now.y, mo: now.mo, d: Math.min(day, daysInMonth(now.y, now.mo)), h: time.h, mi: time.mi }, tz);
      if (thisMonth.getTime() > after.getTime()) return thisMonth;
      const next = new Date(Date.UTC(now.y, now.mo, 1));
      const y = next.getUTCFullYear(); const mo = next.getUTCMonth() + 1;
      return instantOf({ y, mo, d: Math.min(day, daysInMonth(y, mo)), h: time.h, mi: time.mi }, tz);
    }

    default:
      return null;
  }
}

/** True when a schedule that ran is due again at all. */
export function repeats(recurrence: string): boolean {
  return recurrence !== 'exact' && recurrence !== 'once';
}

/**
 * The plan a pre-plan row was implicitly carrying, read back out of its stored instant: the minute,
 * time of day, weekday or day of month it was due at, in the zone it ran on (UTC for rows saved
 * before zones existed). Null for a one-off, which has no rule to recover.
 *
 * The caller persists this on the row the first time it reschedules it. That is what stops the
 * monthly drift for good: a 31st schedule clamped to 28 February keeps `day: 31` in its plan, so
 * March returns to the 31st instead of deriving 28 from the clamped instant. A row that had
 * already drifted before this existed carries the drifted day - the original is not recoverable
 * from the row, and inventing one would move a command the operator can see.
 */
export function legacyPlanFor(row: ScheduleRule & { runAt: Date }): SchedulePlan | null {
  if (!repeats(row.recurrence)) return null;
  // UTC, deliberately. A row with no stored zone ran on UTC, so reading its instant in Riyadh would
  // recover a plan three hours off the clock it actually ran on. Migration 0065 gives every existing
  // row an explicit zone, so after it runs this fallback is reached by nothing; if a NULL row does
  // appear later it is read as UTC, which is the honest reading of a row that says nothing.
  const tz = row.timezone || 'UTC';
  const at = partsIn(row.runAt, tz);
  const time = `${String(at.h).padStart(2, '0')}:${String(at.mi).padStart(2, '0')}`;
  switch (row.recurrence) {
    case 'hourly': return { minute: at.mi };
    case 'daily': return { time };
    case 'weekly': {
      const day = new Date(Date.UTC(at.y, at.mo - 1, at.d)).getUTCDay();
      return { days: [{ day, time }] };
    }
    case 'monthly': return { day: at.d, time };
    default: return null;
  }
}

/**
 * The next due time of a schedule that ran, whatever kind it is.
 *
 * Always strictly after `now` (and never before the stored instant's own occurrence): missed
 * occurrences are skipped, not replayed. The old legacy arithmetic added one period to the stored
 * instant, so after a weekend down an hourly schedule was still due in the past and fired again
 * immediately, hour after hour, until it caught up - a burst of commands to a device. A stale
 * `running` row released the same way re-ran at once, contradicting "never sent again". Computing
 * from `now` through the plan rule (recovered by legacyPlanFor for pre-plan rows) ends both.
 */
export function nextDue(row: ScheduleRule & { runAt: Date }, now: Date = new Date()): Date | null {
  const plan = row.plan ?? legacyPlanFor(row);
  if (!plan) return null;
  const after = now.getTime() > row.runAt.getTime() ? now : row.runAt;
  return nextRunFor({ ...row, plan }, after);
}

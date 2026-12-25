import { legacyPlanFor, nextDue, nextRunFor, parseTime, partsIn, repeats } from '../src/commands/schedule.logic';

/**
 * When a scheduled command is next due.
 *
 * The five rules are the reference's own five. Every wall-clock case is written in a named zone and read
 * back in that same zone, because that is the promise a schedule makes: 08:00 where the operator is, not
 * 08:00 UTC. The api runs on UTC, so a rule that forgot its zone would pass in Riyadh and fail in Cairo.
 */
const CAIRO = 'Africa/Cairo';
const RIYADH = 'Asia/Riyadh';

/** An instant from wall-clock parts in a zone, so the expectations read like the screen. Months are 1-based. */
const at = (zone: string, y: number, mo: number, d: number, h = 9, mi = 0) => {
  // The zone offset at the date in question, read from the platform rather than hard-coded: Cairo has DST.
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const seen = partsIn(new Date(guess), zone);
  const seenAsUtc = Date.UTC(seen.y, seen.mo - 1, seen.d, seen.h, seen.mi);
  return new Date(guess + (guess - seenAsUtc));
};
const parts = (date: Date | null, zone: string) => (date ? partsIn(date, zone) : null);

describe('the five rules', () => {
  it('exact runs once and never comes back', () => {
    const rule = { recurrence: 'exact', plan: null, timezone: CAIRO };
    expect(nextRunFor(rule, at(CAIRO, 2026, 12, 23, 18))).toBeNull();
    expect(repeats('exact')).toBe(false);
    // The rows saved before the five existed say `once`, and must behave the same way.
    expect(nextRunFor({ recurrence: 'once', plan: null, timezone: CAIRO }, at(CAIRO, 2026, 12, 23, 18))).toBeNull();
    expect(repeats('once')).toBe(false);
  });

  it('باستمرار fires every hour at the chosen minute, forever', () => {
    const rule = { recurrence: 'hourly', plan: { minute: 15 }, timezone: CAIRO };
    // The minute is still ahead of us in this hour.
    expect(parts(nextRunFor(rule, at(CAIRO, 2026, 12, 23, 18, 5)), CAIRO)).toEqual({ y: 2026, mo: 12, d: 23, h: 18, mi: 15 });
    // It has just gone: the next one is an hour later, same minute.
    expect(parts(nextRunFor(rule, at(CAIRO, 2026, 12, 23, 18, 15)), CAIRO)).toEqual({ y: 2026, mo: 12, d: 23, h: 19, mi: 15 });
    expect(parts(nextRunFor(rule, at(CAIRO, 2026, 12, 23, 18, 40)), CAIRO)).toEqual({ y: 2026, mo: 12, d: 23, h: 19, mi: 15 });
    // Across midnight, and across a month.
    expect(parts(nextRunFor(rule, at(CAIRO, 2026, 12, 31, 23, 30)), CAIRO)).toEqual({ y: 2027, mo: 1, d: 1, h: 0, mi: 15 });
    // Every hour of a day is the same minute: eleven runs in a row land on :15.
    let cursor = at(CAIRO, 2026, 12, 23, 0, 0);
    for (let i = 0; i < 11; i++) {
      const next = nextRunFor(rule, cursor)!;
      expect(parts(next, CAIRO)!.mi).toBe(15);
      expect(next.getTime()).toBeGreaterThan(cursor.getTime());
      cursor = next;
    }
  });

  it('باستمرار keeps the operator’s zone, not the server’s', () => {
    const rule = { recurrence: 'hourly', plan: { minute: 30 }, timezone: RIYADH };
    // 21:00 UTC is midnight in Riyadh, and the next :30 there is 00:30 local.
    const next = nextRunFor(rule, new Date(Date.UTC(2026, 11, 23, 21, 0)));
    expect(parts(next, RIYADH)).toEqual({ y: 2026, mo: 12, d: 24, h: 0, mi: 30 });
  });

  it('يوميًا keeps the same wall-clock time on the operator’s clock', () => {
    const rule = { recurrence: 'daily', plan: { time: '08:30' }, timezone: CAIRO };
    expect(parts(nextRunFor(rule, at(CAIRO, 2026, 12, 23, 6)), CAIRO)).toEqual({ y: 2026, mo: 12, d: 23, h: 8, mi: 30 });
    expect(parts(nextRunFor(rule, at(CAIRO, 2026, 12, 23, 9)), CAIRO)).toEqual({ y: 2026, mo: 12, d: 24, h: 8, mi: 30 });
    expect(parts(nextRunFor(rule, at(CAIRO, 2026, 12, 31, 23, 30)), CAIRO)).toEqual({ y: 2027, mo: 1, d: 1, h: 8, mi: 30 });
  });

  it('أسبوعيًا picks the soonest ticked day, at that day’s own time', () => {
    // Sunday 08:00 and Tuesday 17:45; 2026-12-23 is a Wednesday.
    const rule = { recurrence: 'weekly', plan: { days: [{ day: 0, time: '08:00' }, { day: 2, time: '17:45' }] }, timezone: CAIRO };
    expect(parts(nextRunFor(rule, at(CAIRO, 2026, 12, 23, 12)), CAIRO)).toEqual({ y: 2026, mo: 12, d: 27, h: 8, mi: 0 });
    // After Sunday morning, Tuesday's own time is next.
    expect(parts(nextRunFor(rule, at(CAIRO, 2026, 12, 27, 9)), CAIRO)).toEqual({ y: 2026, mo: 12, d: 29, h: 17, mi: 45 });
    // Same day, earlier than its time: today.
    expect(parts(nextRunFor(rule, at(CAIRO, 2026, 12, 29, 9)), CAIRO)).toEqual({ y: 2026, mo: 12, d: 29, h: 17, mi: 45 });
  });

  it('شهريًا keeps the day of the month, clamped to a shorter month', () => {
    const rule = { recurrence: 'monthly', plan: { day: 31, time: '09:00' }, timezone: CAIRO };
    expect(parts(nextRunFor(rule, at(CAIRO, 2027, 1, 5)), CAIRO)).toEqual({ y: 2027, mo: 1, d: 31, h: 9, mi: 0 });
    // 31 January + a month is not 31 February: it lands on the 28th, and March asks for the 31st again.
    expect(parts(nextRunFor(rule, at(CAIRO, 2027, 1, 31, 10)), CAIRO)).toEqual({ y: 2027, mo: 2, d: 28, h: 9, mi: 0 });
    expect(parts(nextRunFor(rule, at(CAIRO, 2027, 2, 28, 10)), CAIRO)).toEqual({ y: 2027, mo: 3, d: 31, h: 9, mi: 0 });
  });

  it('reads a time only when it is one', () => {
    expect(parseTime('08:30')).toEqual({ h: 8, mi: 30 });
    expect(parseTime('8:05')).toEqual({ h: 8, mi: 5 });
    expect(parseTime('24:00')).toBeNull();
    expect(parseTime('08:60')).toBeNull();
    expect(parseTime('')).toBeNull();
    expect(parseTime(null)).toBeNull();
  });

  /**
   * Rows created before the five rules say `once`, and the meaning of that value changed under them. The
   * migration renames the stored value to `exact`; the code reads `once` as `exact` as well, so a row that
   * arrives from a backup taken before the migration is still a one-shot and never a silent repeat.
   */
  it('a legacy once row still runs once and closes', () => {
    const runAt = new Date(Date.UTC(2026, 11, 23, 18, 0));
    expect(nextDue({ recurrence: 'once', plan: null, timezone: null, runAt }, runAt)).toBeNull();
    expect(repeats('once')).toBe(false);
    // And it is due at the instant it was saved with, unchanged by the rename.
    expect(nextRunFor({ recurrence: 'once', plan: null, timezone: CAIRO }, new Date(runAt.getTime() - 1000))).toBeNull();
  });

  it('a row with no plan recovers its rule from the stored instant', () => {
    const from = new Date(Date.UTC(2026, 11, 23, 18, 0));
    expect(nextDue({ recurrence: 'daily', plan: null, timezone: null, runAt: from }, from)?.toISOString())
      .toBe('2026-12-24T18:00:00.000Z');
    expect(nextDue({ recurrence: 'exact', plan: null, timezone: null, runAt: from }, from)).toBeNull();
    expect(legacyPlanFor({ recurrence: 'monthly', plan: null, timezone: null, runAt: new Date(Date.UTC(2027, 0, 31, 9, 0)) }))
      .toEqual({ day: 31, time: '09:00' });
  });

  it('a legacy row down for days skips missed occurrences instead of bursting', () => {
    // Due hourly at :15, last due three days ago. The old arithmetic answered "an hour after the
    // stored instant" - still in the past - so it fired again at once, every hour it had missed.
    const runAt = new Date(Date.UTC(2026, 11, 20, 10, 15));
    const now = new Date(Date.UTC(2026, 11, 23, 10, 20));
    const next = nextDue({ recurrence: 'hourly', plan: null, timezone: null, runAt }, now);
    expect(next?.toISOString()).toBe('2026-12-23T11:15:00.000Z');
    expect(next!.getTime()).toBeGreaterThan(now.getTime());
    // The stale-release shape: released long after it was due, it waits for its next time and is
    // never immediately re-run.
    const daily = nextDue(
      { recurrence: 'daily', plan: null, timezone: null, runAt: new Date(Date.UTC(2026, 11, 20, 8, 0)) },
      now,
    );
    expect(daily?.toISOString()).toBe('2026-12-24T08:00:00.000Z');
  });

  it('a legacy monthly row on the 31st returns to the 31st after February', () => {
    const jan31 = new Date(Date.UTC(2027, 0, 31, 9, 0));
    const plan = legacyPlanFor({ recurrence: 'monthly', plan: null, timezone: null, runAt: jan31 });
    const feb = nextDue({ recurrence: 'monthly', plan: null, timezone: null, runAt: jan31 }, jan31);
    expect(feb?.toISOString()).toBe('2027-02-28T09:00:00.000Z');
    // With the recovered plan persisted (what the service now writes), March is the 31st again -
    // not the 28th the clamped instant alone would have derived.
    const mar = nextDue({ recurrence: 'monthly', plan, timezone: 'UTC', runAt: feb! }, feb!);
    expect(mar?.toISOString()).toBe('2027-03-31T09:00:00.000Z');
  });
});

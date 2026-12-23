import { nextRunAt, repeats } from '../src/commands/schedule.logic';

/**
 * When a repeating schedule is due again.
 *
 * Every date here is built from local parts and read back the same way, because that is the promise a
 * schedule makes: the same wall-clock time on the operator's clock, not the same UTC instant. The month
 * cases are the ones a wrong answer hides in - a daily command that runs twice, a monthly one that skips
 * February.
 */
describe('the next time a schedule runs', () => {
  const at = (y: number, m: number, d: number, h = 9, min = 0) => new Date(y, m, d, h, min, 0, 0);
  const parts = (d: Date | null) => (d ? [d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()] : null);

  it('does not come back when it runs once', () => {
    expect(nextRunAt(at(2026, 11, 23, 18), 'once')).toBeNull();
    expect(repeats('once')).toBe(false);
    expect(repeats('daily')).toBe(true);
  });

  it('adds a day, a week, or a month, at the same time of day', () => {
    expect(parts(nextRunAt(at(2026, 11, 23, 18), 'daily'))).toEqual([2026, 11, 24, 18, 0]);
    expect(parts(nextRunAt(at(2026, 11, 23, 18), 'weekly'))).toEqual([2026, 11, 30, 18, 0]);
    expect(parts(nextRunAt(at(2026, 11, 23, 18), 'monthly'))).toEqual([2027, 0, 23, 18, 0]);
  });

  it('keeps the wall clock across a month and a year boundary', () => {
    expect(parts(nextRunAt(at(2026, 11, 31, 23, 30), 'daily'))).toEqual([2027, 0, 1, 23, 30]);
    expect(parts(nextRunAt(at(2026, 11, 28, 8, 15), 'weekly'))).toEqual([2027, 0, 4, 8, 15]);
  });

  it('clamps the 31st to the last day of a shorter month', () => {
    // 31 January is not 31 February. The count always starts from the stored time, so the next month asks
    // for the 31st again and lands wherever that day exists.
    expect(parts(nextRunAt(at(2027, 0, 31, 9), 'monthly'))).toEqual([2027, 1, 28, 9, 0]);
    expect(parts(nextRunAt(at(2027, 2, 31, 9), 'monthly'))).toEqual([2027, 3, 30, 9, 0]);
  });

  it('rolls the year over', () => {
    expect(parts(nextRunAt(at(2026, 11, 31, 20), 'monthly'))).toEqual([2027, 0, 31, 20, 0]);
  });
});

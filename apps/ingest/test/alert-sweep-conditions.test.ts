import {
  expiryKey, formatDate, offlineDue, outageKey, quietMinutes, simExpiryMatches, startOfDay,
} from '../src/processing/alert-rules/sweep-conditions';

/**
 * The two conditions no position can decide, on their own.
 *
 * «المدة الغير متصلة» and «انتهاء صلاحية الجهاز» are the sweeper's business, and the arithmetic and the
 * re-fire rule are the parts that go wrong quietly: an off-by-one day raises an expiry a day early, and
 * a missing guard raises an outage for every vehicle that has never reported at all.
 */

const NOW = new Date('2026-12-24T09:00:00Z');
const minutesAgo = (n: number): Date => new Date(NOW.getTime() - n * 60_000);
const daysFromNow = (n: number): Date => new Date(NOW.getTime() + n * 24 * 60 * 60_000);

describe('how long a vehicle has been quiet', () => {
  it('counts the gap in whole minutes', () => {
    expect(quietMinutes(minutesAgo(90), NOW)).toBe(90);
    expect(quietMinutes(new Date(NOW.getTime() - 30_000), NOW)).toBe(0);
  });

  it('a vehicle that has never reported is not disconnected', () => {
    expect(quietMinutes(null, NOW)).toBeNull();
    expect(quietMinutes(undefined, NOW)).toBeNull();
    expect(offlineDue(null, NOW, 30)).toBe(false);
  });

  it('a position from the future is not an outage either', () => {
    expect(quietMinutes(new Date(NOW.getTime() + 60_000), NOW)).toBeNull();
  });

  it('is due at the rule\'s own minutes, and not before', () => {
    expect(offlineDue(minutesAgo(29), NOW, 30)).toBe(false);
    expect(offlineDue(minutesAgo(30), NOW, 30)).toBe(true);
    expect(offlineDue(minutesAgo(31), NOW, 30)).toBe(true);
    // A second rule on the same outage asks for more, and gets its own answer.
    expect(offlineDue(minutesAgo(31), NOW, 120)).toBe(false);
  });

  it('identifies an outage by the instant it began', () => {
    expect(outageKey(minutesAgo(60))).toBe(outageKey(minutesAgo(60)));
    expect(outageKey(minutesAgo(60))).not.toBe(outageKey(minutesAgo(59)));
  });
});

describe('a SIM date against the state the rule asks for', () => {
  it('sim_expired matches a date behind us, and nothing else', () => {
    expect(simExpiryMatches(daysFromNow(-1), NOW, 7, 'sim_expired')).toBe(true);
    expect(simExpiryMatches(daysFromNow(1), NOW, 7, 'sim_expired')).toBe(false);
    expect(simExpiryMatches(startOfDay(NOW), NOW, 7, 'sim_expired')).toBe(false);
  });

  it('sim_expiring matches inside the rule\'s own window, today included', () => {
    expect(simExpiryMatches(startOfDay(NOW), NOW, 7, 'sim_expiring')).toBe(true);
    expect(simExpiryMatches(daysFromNow(7), NOW, 7, 'sim_expiring')).toBe(true);
    expect(simExpiryMatches(daysFromNow(8), NOW, 7, 'sim_expiring')).toBe(false);
    expect(simExpiryMatches(daysFromNow(-1), NOW, 7, 'sim_expiring')).toBe(false);
  });

  it('the device half has no source, so it never matches', () => {
    for (const state of ['expired', 'expiring']) {
      expect(simExpiryMatches(daysFromNow(-5), NOW, 7, state)).toBe(false);
      expect(simExpiryMatches(daysFromNow(5), NOW, 7, state)).toBe(false);
    }
  });

  it('a vehicle with no SIM date matches nothing', () => {
    expect(simExpiryMatches(null, NOW, 7, 'sim_expiring')).toBe(false);
  });

  it('one alert per date and state: editing the date makes it a new one', () => {
    const a = expiryKey(daysFromNow(3), 'sim_expiring');
    expect(expiryKey(daysFromNow(3), 'sim_expiring')).toBe(a);
    expect(expiryKey(daysFromNow(4), 'sim_expiring')).not.toBe(a);
    expect(expiryKey(daysFromNow(3), 'sim_expired')).not.toBe(a);
  });

  it('dates read the way the platform shows them', () => {
    expect(formatDate(new Date('2027-03-12T00:00:00Z'))).toBe('12/03/2027');
  });
});

// Cairo is the timezone the fleet is read in, and Egypt moves the clocks at midnight on the last
// Friday of April: 2026-04-24 starts at 01:00 and is 23 hours long. Node re-reads TZ when it changes.
process.env.TZ = 'Africa/Cairo';

import { dayRange } from '../src/lib/trip-format';

describe('dayRange', () => {
  test('an ordinary day runs from local midnight to the last millisecond of the same day', () => {
    const { from, to } = dayRange('2026-12-09');
    expect(new Date(from).getHours()).toBe(0);
    expect(new Date(from).getDate()).toBe(9);
    expect(new Date(to).getDate()).toBe(9);
    expect(new Date(to).getHours()).toBe(23);
    expect(new Date(to).getMinutes()).toBe(59);
  });

  test('the day the clocks move stays 23 hours long and does not pull in the next morning', () => {
    const { from, to } = dayRange('2026-04-24');
    // 2026-04-24T00:00 does not exist in Cairo; the day begins at 01:00 EEST.
    expect(from).toBe('2026-04-23T22:00:00.000Z');
    // The old "start + 24h" ended at 00:59:59 on the 25th. The day ends at 23:59:59 on the 24th.
    expect(to).toBe('2026-04-24T20:59:59.999Z');
    expect(new Date(to).getDate()).toBe(24);
  });
});

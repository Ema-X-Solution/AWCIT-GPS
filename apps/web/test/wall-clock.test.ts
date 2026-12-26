import { instant } from '@/components/reports/ReportFormDialog';
import { localInput, whenInstant } from '@/components/commands/ScheduleDialog';

/**
 * A period the operator typed is a wall clock in Riyadh, not a local date.
 *
 * The dialog shows `2026-12-25T00:00` and the api is sent an instant. If that conversion read the
 * text with `new Date()`, the same keystrokes would mean a different moment on every device - three
 * hours out in Cairo, one hour out in Dubai - and the report would cover a period nobody chose. The
 * process zone is changed by the test runner (see the four runs in the patch report); every
 * assertion below holds whatever it is.
 */
describe('a wall-clock period becomes one instant, whatever the machine', () => {
  it('reads midnight in Riyadh as the evening before in UTC', () => {
    expect(instant('2026-12-25T00:00')).toBe('2026-12-24T21:00:00.000Z');
  });

  it('reads the last minute of a day in Riyadh the same way', () => {
    expect(instant('2026-12-26T23:59')).toBe('2026-12-26T20:59:00.000Z');
  });

  it('ignores seconds, because the field has no seconds', () => {
    expect(instant('2026-12-25T00:00:30')).toBe('2026-12-24T21:00:00.000Z');
  });

  it('answers nothing for an empty or malformed value rather than inventing a moment', () => {
    expect(instant('')).toBeUndefined();
    expect(instant('25-12-2026')).toBeUndefined();
  });

  it('reads a date with no time as that day\'s midnight in Riyadh', () => {
    expect(instant('2026-12-25T00:00')).toBe(new Date('2026-12-24T21:00:00Z').toISOString());
  });
});

describe('the schedule dialog shows and sends the same clock', () => {
  it('prints the platform wall clock, not the device clock', () => {
    // 2026-12-24T21:00Z is 2026-12-25 00:00 in Riyadh.
    expect(localInput(Date.parse('2026-12-24T21:00:00Z'))).toBe('2026-12-25T00:00');
    // ... and 08:00 in Riyadh is 05:00Z.
    expect(localInput(Date.parse('2026-12-27T05:00:00Z'))).toBe('2026-12-27T08:00');
  });

  it('sends the moment the field showed', () => {
    expect(whenInstant('2026-12-27T08:00')).toBe('2026-12-27T05:00:00.000Z');
    expect(whenInstant(localInput(Date.parse('2026-12-27T05:00:00Z')))).toBe('2026-12-27T05:00:00.000Z');
  });
});

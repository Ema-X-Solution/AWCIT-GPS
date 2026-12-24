import {
  ALERT_RULE_TYPES, ALERT_RULE_TYPE_CODES, alwaysSchedule, checkRuleParams, cleanRuleParams, emptySchedule,
  requiredLists, scheduleCovers, weekendSchedule, workdaysSchedule,
} from '../src/alert-rules';

/**
 * The rule contract: twenty types, each with the fields the platform asks for, and a parameter set
 * that either fits its type or is refused.
 *
 * These are the rules that decide whether the form can save what it drew, whether the api stores a
 * parameter the type does not use, and whether a rule armed for office hours fires at three in the
 * morning. They are checked here once so the form, the api and the engine cannot disagree.
 */
describe('the type catalogue', () => {
  it('has the twenty types we build, in the platform order', () => {
    expect(ALERT_RULE_TYPE_CODES).toHaveLength(20);
    expect(ALERT_RULE_TYPE_CODES[0]).toBe('overspeed');
    expect(ALERT_RULE_TYPE_CODES[19]).toBe('device_expiry');
    expect(new Set(ALERT_RULE_TYPE_CODES).size).toBe(20);
    // «أحداث مخصصة» is out of scope until the platform's protocol event catalogue is understood.
    expect(ALERT_RULE_TYPE_CODES).not.toContain('custom_event');
  });

  it('gives every code a spec, and SOS no parameters at all', () => {
    for (const code of ALERT_RULE_TYPE_CODES) expect(ALERT_RULE_TYPES[code]).toBeDefined();
    expect(ALERT_RULE_TYPES.sos.fields).toHaveLength(0);
  });

  it('asks for exactly the fields the platform shows, in order', () => {
    expect(ALERT_RULE_TYPES.overspeed.fields.map((f) => f.key)).toEqual(['speedLimitKmh', 'durationSeconds']);
    expect(ALERT_RULE_TYPES.move_duration.fields.map((f) => f.key)).toEqual(['moveMinutes', 'parkingMinutes']);
    expect(ALERT_RULE_TYPES.poi_stop_duration.fields.map((f) => f.key)).toEqual(['stopMinutes', 'toleranceM', 'poiIds']);
    expect(ALERT_RULE_TYPES.device_expiry.fields.map((f) => f.key)).toEqual(['days', 'expiryState']);
    expect(ALERT_RULE_TYPES.ignition_change.fields[0].options).toEqual(['all', 'on', 'off']);
  });
});

describe('checking parameters', () => {
  it('accepts a complete overspeed rule', () => {
    expect(checkRuleParams('overspeed', { speedLimitKmh: 90, durationSeconds: 60 }).ok).toBe(true);
  });

  it('refuses a missing required field and names it', () => {
    const check = checkRuleParams('overspeed', { speedLimitKmh: 90 });
    expect(check.ok).toBe(false);
    expect(check.invalid).toEqual(['durationSeconds']);
  });

  it('refuses a value outside its bounds instead of clamping it', () => {
    expect(checkRuleParams('overspeed', { speedLimitKmh: 400, durationSeconds: 0 }).invalid).toEqual(['speedLimitKmh']);
    expect(checkRuleParams('overspeed', { speedLimitKmh: 0, durationSeconds: 0 }).invalid).toEqual(['speedLimitKmh']);
  });

  it('refuses a select code that is not in the list', () => {
    expect(checkRuleParams('ignition_change', { state: 'maybe' }).invalid).toEqual(['state']);
    expect(checkRuleParams('ignition_change', { state: 'on' }).ok).toBe(true);
  });

  it('refuses an empty list the platform insists on, and allows an absent optional one', () => {
    expect(checkRuleParams('geofence_enter', { zoneIds: [] }).invalid).toEqual(['zoneIds']);
    expect(checkRuleParams('geofence_enter', { zoneIds: ['a'] }).ok).toBe(true);
    // «بداية الحركة» asks for the stop duration only; the parking minimum belongs to other types.
    expect(checkRuleParams('movement_start', { stopMinutes: 10 }).ok).toBe(true);
    expect(checkRuleParams('move_duration', { moveMinutes: 10 }).ok).toBe(true);
  });

  it('drops a parameter the type does not use, rather than storing it', () => {
    expect(cleanRuleParams('stop_duration', { stopMinutes: 15, zoneIds: ['x'], driverIds: ['y'] }))
      .toEqual({ stopMinutes: 15 });
    expect(cleanRuleParams('sos', { anything: 1 })).toEqual({});
  });
});

describe('the lists a type depends on', () => {
  it('names what has to exist before the type can be saved', () => {
    expect(requiredLists('geofence_both')).toEqual(['zones']);
    expect(requiredLists('driver_change')).toEqual(['drivers']);
    expect(requiredLists('poi_idle_duration')).toEqual(['poi']);
    expect(requiredLists('overspeed')).toEqual([]);
    expect(requiredLists('sos')).toEqual([]);
  });
});

describe('the weekly grid', () => {
  // 2026-12-20 is a Sunday, which is day 0 of the platform's week.
  const sundayAt = (hour: number) => new Date(Date.UTC(2026, 11, 20, hour, 0, 0));

  it('runs all the time when the grid is switched off', () => {
    const off = emptySchedule();
    expect(scheduleCovers(off, sundayAt(3))).toBe(true);
    expect(scheduleCovers(null, sundayAt(3))).toBe(true);
  });

  it('covers every slot «دائما» and none when the grid is empty but on', () => {
    expect(scheduleCovers(alwaysSchedule(), sundayAt(3))).toBe(true);
    expect(scheduleCovers(alwaysSchedule(), sundayAt(23))).toBe(true);
    expect(scheduleCovers({ enabled: true, days: emptySchedule().days }, sundayAt(3))).toBe(false);
  });

  it('puts the working week on Sunday to Thursday, and the weekend on Friday and Saturday', () => {
    expect(scheduleCovers(workdaysSchedule(), sundayAt(9))).toBe(true);
    // Friday 09:00 is day 5.
    expect(scheduleCovers(workdaysSchedule(), new Date(Date.UTC(2026, 11, 25, 9)))).toBe(false);
    expect(scheduleCovers(weekendSchedule(), new Date(Date.UTC(2026, 11, 25, 9)))).toBe(true);
    expect(scheduleCovers(weekendSchedule(), sundayAt(9))).toBe(false);
  });

  it('reads the instant in the fleet timezone, not in UTC', () => {
    // 21:00 UTC is 00:00 the next day in Riyadh (UTC+3), which moves both the day and the slot.
    const schedule = { enabled: true, days: alwaysSchedule().days.map((row, day) => row.map((_, slot) => day === 1 && slot === 0)) };
    expect(scheduleCovers(schedule, new Date(Date.UTC(2026, 11, 20, 21)), 180)).toBe(true);
    expect(scheduleCovers(schedule, new Date(Date.UTC(2026, 11, 20, 21)), 0)).toBe(false);
  });
});

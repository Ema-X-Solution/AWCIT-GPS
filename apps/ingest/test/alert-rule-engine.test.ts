import type { RuleSchedule } from '@awcit/core';
import { EvalContext, evaluateRule, fixedCheckCoverage, RuleSpec, RuleState, Sample } from '../src/processing/alert-rules/rule-engine';

/**
 * The rule engine on its own: a position in, a decision per rule out.
 *
 * These are the checks that were impossible before the engine existed, because nothing read
 * `alert_rules` at all. Each one feeds the engine the position stream a device would send and asserts
 * what the operator's rule does with it: the alert carries the rule's id, the rule's own parameter is
 * the one that decides, and an episode alerts once rather than on every position.
 */

const T0 = Date.parse('2026-12-24T06:00:00Z');
const at = (seconds: number): number => T0 + seconds * 1000;

/** One position, moving unless a test says otherwise. */
function sample(seconds: number, overrides: Partial<Sample> = {}): Sample {
  return {
    ts: at(seconds), lat: 24.75, lon: 46.65, speedKmh: 0, ignition: false, moving: false, ...overrides,
  };
}

const moving = (seconds: number, speedKmh = 60, overrides: Partial<Sample> = {}) =>
  sample(seconds, { speedKmh, moving: true, ignition: true, ...overrides });

function rule(overrides: Partial<RuleSpec> & Pick<RuleSpec, 'type'>): RuleSpec {
  return {
    id: 'rule-1', name: 'قاعدة', params: {}, scheduleEnabled: false, schedule: null, zones: [], pois: [],
    notify: { emailEnabled: false, emails: null, webhookEnabled: false, webhookUrl: null, webhookTitle: null, shareEmailEnabled: false, shareEmails: null, commandEnabled: false, commandType: null },
    ...overrides,
  };
}

/** Feeds a rule the positions in order, exactly as the ingest does, and answers what fired. */
function run(spec: RuleSpec, samples: Sample[], ctx: EvalContext = { utcOffsetMinutes: 0 }, start: RuleState = {}) {
  let state = start;
  const alerts: Array<{ ts: number; ruleId: string; message: string; data: Record<string, unknown> }> = [];
  const states: RuleState[] = [];
  for (const s of samples) {
    const outcome = evaluateRule(spec, state, s, ctx);
    state = outcome.state;
    states.push(state);
    if (outcome.alert) alerts.push({ ts: s.ts, ruleId: outcome.alert.ruleId, message: outcome.alert.message, data: outcome.alert.data });
  }
  return { alerts, state, states };
}

const square = [
  { lat: 24.70, lon: 46.60 }, { lat: 24.70, lon: 46.70 },
  { lat: 24.80, lon: 46.70 }, { lat: 24.80, lon: 46.60 },
];
const zone = { id: 'zone-1', name: 'المستودع', fence: { id: 'zone-1', shape: 'polygon' as const, polygon: square, alertOnEnter: true, alertOnExit: true } };

describe('overspeed', () => {
  const spec = rule({ type: 'overspeed', params: { speedLimitKmh: 90, durationSeconds: 60 } });

  it('waits the rule\'s own duration, then alerts with the rule id and both speeds', () => {
    const { alerts } = run(spec, [moving(0, 120), moving(30, 120), moving(60, 120)]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].ruleId).toBe('rule-1');
    expect(alerts[0].data).toMatchObject({ speedKmh: 120, limitKmh: 90, durationSeconds: 60 });
    expect(alerts[0].message).toContain('120');
    expect(alerts[0].message).toContain('90');
  });

  it('uses the rule\'s limit, not the vehicle\'s: 100 km/h is under a 120 rule', () => {
    const fast = rule({ type: 'overspeed', params: { speedLimitKmh: 120, durationSeconds: 0 } });
    expect(run(fast, [moving(0, 100)]).alerts).toHaveLength(0);
  });

  it('alerts once per episode, not once per position', () => {
    const { alerts } = run(spec, [moving(0, 120), moving(60, 120), moving(70, 130), moving(80, 125)]);
    expect(alerts).toHaveLength(1);
  });

  it('a drop under the limit starts a new episode', () => {
    const { alerts } = run(spec, [moving(0, 120), moving(60, 120), moving(90, 40), moving(100, 120), moving(160, 120)]);
    expect(alerts.map((a) => a.ts)).toEqual([at(60), at(160)]);
  });

  it('continues an episode it was handed from the database, instead of starting over', () => {
    // A restart: the state the previous instance wrote is what the new one is given.
    const { alerts } = run(spec, [moving(60, 120)], { utcOffsetMinutes: 0 }, { since: at(0), alerted: false });
    expect(alerts).toHaveLength(1);
  });
});

describe('durations', () => {
  it('stop_duration fires after the rule\'s minutes of standing still', () => {
    const spec = rule({ type: 'stop_duration', params: { stopMinutes: 10 } });
    const { alerts } = run(spec, [sample(0), sample(300), sample(600)]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].ruleId).toBe('rule-1');
    expect(alerts[0].data).toMatchObject({ minutes: 10 });
    expect(alerts[0].message).toContain('مدة التوقف');
  });

  it('a moving position clears a stop episode', () => {
    const spec = rule({ type: 'stop_duration', params: { stopMinutes: 10 } });
    expect(run(spec, [sample(0), moving(300), sample(600), sample(900)]).alerts).toHaveLength(0);
  });

  it('ignition_duration needs the ignition bit and fires on the rule\'s minutes', () => {
    const spec = rule({ type: 'ignition_duration', params: { ignitionMinutes: 5 } });
    const on = (s: number) => sample(s, { ignition: true, moving: false });
    expect(run(spec, [on(0), on(120), on(300)]).alerts).toHaveLength(1);
    // No ignition bit at all: the rule cannot decide, so it stays quiet rather than guessing.
    expect(run(spec, [sample(0), sample(300)]).alerts).toHaveLength(0);
  });

  it('idle_duration is stopped with the engine on, not merely stopped', () => {
    const spec = rule({ type: 'idle_duration', params: { idleMinutes: 5 } });
    const idle = (s: number) => sample(s, { ignition: true, moving: false });
    expect(run(spec, [idle(0), idle(300)]).alerts).toHaveLength(1);
    // Engine off, same position: that is a stop, not idle.
    expect(run(spec, [sample(0), sample(300)]).alerts).toHaveLength(0);
  });

  it('move_duration keeps going through a parking pause shorter than the rule allows', () => {
    const spec = rule({ type: 'move_duration', params: { moveMinutes: 10, parkingMinutes: 10 } });
    const { alerts } = run(spec, [moving(0), sample(120), moving(600)]);
    expect(alerts).toHaveLength(1);
  });

  it('move_duration restarts when the parking pause is longer than the rule allows', () => {
    const spec = rule({ type: 'move_duration', params: { moveMinutes: 10, parkingMinutes: 2 } });
    expect(run(spec, [moving(0), sample(300), moving(600)]).alerts).toHaveLength(0);
  });
});

describe('edges', () => {
  it('ignition_change fires on the edge the rule asks for', () => {
    const on = rule({ type: 'ignition_change', params: { state: 'on' } });
    const { alerts } = run(on, [sample(0, { ignition: false }), sample(10, { ignition: true }), sample(20, { ignition: false })]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].message).toContain('تشغيل');
  });

  it('movement_start fires when a stop long enough ends', () => {
    const spec = rule({ type: 'movement_start', params: { stopMinutes: 10 } });
    const { alerts } = run(spec, [sample(0), moving(900)]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].message).toContain('بداية الحركة');
  });

  it('movement_start stays quiet after a short stop', () => {
    const spec = rule({ type: 'movement_start', params: { stopMinutes: 10 } });
    expect(run(spec, [sample(0), moving(60)]).alerts).toHaveLength(0);
  });
});

describe('geofences', () => {
  it('records the first reading and alerts on the crossing after it', () => {
    const inside = sample(0);
    const outside = sample(10, { lat: 24.60, lon: 46.65 });
    const spec = rule({ type: 'geofence_exit', zones: [zone] });
    const { alerts } = run(spec, [inside, inside, outside]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].data).toMatchObject({ zoneId: 'zone-1', entered: false });
    expect(alerts[0].message).toContain('المستودع');
  });

  it('an enter rule ignores the exit, and geofence_both reports either direction', () => {
    const outside = sample(0, { lat: 24.60, lon: 46.65 });
    const inside = sample(10);
    expect(run(rule({ type: 'geofence_enter', zones: [zone] }), [outside, inside]).alerts).toHaveLength(1);
    expect(run(rule({ type: 'geofence_exit', zones: [zone] }), [outside, inside]).alerts).toHaveLength(0);
    expect(run(rule({ type: 'geofence_both', zones: [zone] }), [outside, inside, outside]).alerts).toHaveLength(2);
  });

  it('a vehicle that starts inside has not just entered', () => {
    expect(run(rule({ type: 'geofence_enter', zones: [zone] }), [sample(0), sample(10)]).alerts).toHaveLength(0);
  });
});

describe('points of interest', () => {
  const poi = { id: 'poi-1', name: 'محطة الوقود', lat: 24.75, lon: 46.65 };
  const spec = rule({ type: 'poi_stop_duration', params: { stopMinutes: 5, toleranceM: 100 }, pois: [poi] });

  it('fires after the rule\'s minutes stopped at the point', () => {
    const { alerts } = run(spec, [sample(0), sample(300)]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].message).toContain('محطة الوقود');
  });

  it('stays quiet when the stop is outside the tolerance', () => {
    const far = sample(0, { lat: 24.90 });
    expect(run(spec, [far, sample(300, { lat: 24.90 })]).alerts).toHaveLength(0);
  });
});

describe('distance', () => {
  it('fires once a period when the period total passes the rule\'s limit', () => {
    const spec = rule({ type: 'distance', params: { distanceKm: 500, periodDays: 7 } });
    const ctx = { utcOffsetMinutes: 0, periodDistanceM: 520_000 };
    const first = run(spec, [moving(0)], ctx);
    expect(first.alerts).toHaveLength(1);
    expect(first.alerts[0].data).toMatchObject({ distanceKm: 520, limitKm: 500, periodDays: 7 });
    // The same period does not alert again on the next position.
    expect(run(spec, [moving(60)], ctx, first.state).alerts).toHaveLength(0);
  });

  it('stays quiet under the limit', () => {
    const spec = rule({ type: 'distance', params: { distanceKm: 500, periodDays: 7 } });
    expect(run(spec, [moving(0)], { utcOffsetMinutes: 0, periodDistanceM: 480_000 }).alerts).toHaveLength(0);
  });
});

describe('the weekly grid', () => {
  /** A grid armed everywhere except the day and slot of the position under test. */
  function disarmedAt(ts: number): RuleSchedule {
    const date = new Date(ts);
    const days = Array.from({ length: 7 }, () => Array.from({ length: 8 }, () => true));
    days[date.getUTCDay()][Math.floor(date.getUTCHours() / 3)] = false;
    return { enabled: true, days };
  }

  it('a rule that is not armed at that moment does not fire, but keeps tracking', () => {
    const spec = rule({ type: 'stop_duration', params: { stopMinutes: 10 }, scheduleEnabled: true, schedule: disarmedAt(at(600)) });
    const { alerts, state } = run(spec, [sample(0), sample(600)]);
    expect(alerts).toHaveLength(0);
    // The episode is still known, so arming the rule does not restart the clock.
    expect(state.since).toBe(at(0));
  });

  it('an armed rule with the same parameters fires', () => {
    const days = Array.from({ length: 7 }, () => Array.from({ length: 8 }, () => true));
    const spec = rule({ type: 'stop_duration', params: { stopMinutes: 10 }, scheduleEnabled: true, schedule: { enabled: true, days } });
    expect(run(spec, [sample(0), sample(600)]).alerts).toHaveLength(1);
  });
});

describe('what the engine will not guess', () => {
  it('a type that needs more than positions raises nothing', () => {
    for (const type of ['driver_change', 'fuel', 'sos', 'task_status', 'device_expiry', 'offline_duration', 'driver_change_permission'] as const) {
      const spec = rule({ type });
      expect(run(spec, [moving(0, 120), sample(600), moving(1200, 120)]).alerts).toHaveLength(0);
    }
  });
});

describe('fixed-check coverage and the weekly grid', () => {
  // T0 is Thursday 06:00 UTC. This grid arms Thursdays (day 4) in the 06:00-09:00 slot only.
  const thursdayMorning: RuleSchedule = {
    enabled: true,
    days: Array.from({ length: 7 }, (_, day) =>
      Array.from({ length: 8 }, (_, slot) => day === 4 && slot === 2)),
  };
  const speedRule = rule({ type: 'overspeed', scheduleEnabled: true, schedule: thursdayMorning });
  const zoneRule = rule({ type: 'geofence_enter', scheduleEnabled: true, schedule: thursdayMorning, zones: [zone] });

  it('an armed rule covers the fixed checks, so one event alerts once', () => {
    const coverage = fixedCheckCoverage([speedRule, zoneRule], at(0), 0);
    expect(coverage.overspeed).toBe(true);
    expect(coverage.zones.get('zone-1')).toEqual({ enter: true, exit: false });
  });

  it('a rule outside its grid does not silence the fixed speed or zone checks', () => {
    // Friday 06:00 UTC: the rules do not fire, so the vehicle's own limit and the zone's own
    // switches must be the backstop instead of a blind spot.
    const friday = at(24 * 3600);
    const coverage = fixedCheckCoverage([speedRule, zoneRule], friday, 0);
    expect(coverage.overspeed).toBe(false);
    expect(coverage.zones.has('zone-1')).toBe(false);
  });

  it('a rule with no grid covers at every instant', () => {
    const always = rule({ type: 'overspeed' });
    expect(fixedCheckCoverage([always], at(24 * 3600), 0).overspeed).toBe(true);
  });
});

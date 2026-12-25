/**
 * The rule engine: one incoming position in, one decision per armed rule out.
 *
 * This is the piece that was missing. Until now the ingest raised two fixed checks (the vehicle's own
 * speed limit and a zone's enter/exit switches) and nothing read `alert_rules` at all, so a rule an
 * operator wrote was stored, listed and switched on without ever being evaluated. Everything here is
 * pure: a rule, the state it kept from the previous position, and the position itself. No database, no
 * clock of its own, no I/O, so every branch below is provable in a unit test.
 *
 * The rule's own parameters decide, never the vehicle's settings: an overspeed rule fires at the limit
 * the rule was written with, a stop rule waits the minutes the rule asks for.
 */
import type { AlertRuleType, RuleParams, RuleSchedule } from '@awcit/core';
import { distanceMeters, scheduleCovers } from '@awcit/core';
import { Fence, isInside } from '../geofence-detector';
import { alertMessage } from './messages';
import { NO_NOTIFICATIONS, RuleNotifySettings } from './rule-notifications';

/** A zone a rule watches, resolved from the geofences table when the rules were cached. */
export interface RuleZone { id: string; name: string; fence: Fence }

/** A point of interest a rule watches, resolved from the landmarks table. */
export interface RulePoi { id: string; name: string; lat: number; lon: number }

/** One rule, as the engine reads it. Only enabled rules reach the engine, and only the ones that watch
 *  this vehicle or the whole fleet. */
export interface RuleSpec {
  id: string;
  name: string;
  type: AlertRuleType;
  params: RuleParams;
  scheduleEnabled: boolean;
  schedule: RuleSchedule | null;
  zones: RuleZone[];
  pois: RulePoi[];
  /** What else happens when this rule fires: email, webhook, share email, device command. */
  notify: RuleNotifySettings;
}

export { NO_NOTIFICATIONS };

/** One position, as the rules see it. `moving` is decided by the vehicle's own accuracy settings. */
export interface Sample {
  ts: number;
  lat: number;
  lon: number;
  speedKmh: number;
  ignition: boolean | null;
  moving: boolean;
}

/**
 * What a rule remembers between positions. It is stored per (vehicle, rule) as jsonb, so a restart or a
 * second ingest instance continues the same episode instead of raising the same alert again.
 */
export interface RuleState {
  /** When the episode this rule is watching began, in ms. Null means no episode is running. */
  since?: number | null;
  /** Whether the running episode has already raised its alert. */
  alerted?: boolean;
  /** Geofence rules: zone id -> whether the vehicle was inside at the previous position. */
  inside?: Record<string, boolean>;
  /** POI rules: the point of interest the vehicle is currently stopped at, if any. */
  poiId?: string | null;
  /** Ignition-change rules: the ignition bit at the previous position. */
  prevIgnition?: boolean | null;
  /** Move and idle rules: when the pause that may end the episode began. */
  pausedSince?: number | null;
  /** Distance rules: the instant the current period ends, so one period alerts once. */
  periodEnd?: string | null;
  /** The sweeper's episode identity: the instant a vehicle went quiet, or a SIM date and its state. */
  key?: string | null;
}

/** What the engine says when a rule fires. The publisher writes it, the web reads it as it stands. */
export interface RuleAlert {
  ruleId: string;
  type: AlertRuleType;
  message: string;
  geofenceId?: string;
  data: Record<string, string | number | boolean | null>;
}

export interface EvalContext {
  /** The fleet's own offset from UTC, for the weekly grid. */
  utcOffsetMinutes: number;
  /** The distance covered over a distance rule's own period, in metres. Supplied by the caller, which
   *  reads it from the trips table; the engine never queries. */
  periodDistanceM?: number;
}

const MINUTE_MS = 60_000;

/** A numeric parameter, or the fallback when the rule carries nothing usable. */
function num(params: RuleParams, key: string, fallback: number | null = null): number | null {
  const value = params[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A string parameter, or null. */
function text(params: RuleParams, key: string): string | null {
  const value = params[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Whole minutes between two instants, for a message a person reads. */
const minutesBetween = (from: number, to: number): number => Math.max(0, Math.round((to - from) / MINUTE_MS));

/** Whether a rule may fire at an instant: no weekly grid, or the grid covers that instant. */
export function ruleArmed(rule: Pick<RuleSpec, 'scheduleEnabled' | 'schedule'>, ts: number, utcOffsetMinutes: number): boolean {
  return !rule.scheduleEnabled || scheduleCovers(rule.schedule, new Date(ts), utcOffsetMinutes);
}

/**
 * What the fixed overspeed and zone checks must stand down on at one instant.
 *
 * Only a rule that is armed at that instant covers the fixed check. A rule whose weekly grid is
 * currently off does not fire, so it must not silence the vehicle's own limit or the zone's own
 * switches either: that pairing left nights and weekends with no alert at all. When the grid turns
 * back on, the rule covers again and the fixed check stands down, so one event still alerts once.
 */
export function fixedCheckCoverage(
  rules: RuleSpec[], ts: number, utcOffsetMinutes: number,
): { overspeed: boolean; zones: Map<string, { enter: boolean; exit: boolean }> } {
  const zones = new Map<string, { enter: boolean; exit: boolean }>();
  let overspeed = false;
  for (const rule of rules) {
    if (!ruleArmed(rule, ts, utcOffsetMinutes)) continue;
    if (rule.type === 'overspeed') overspeed = true;
    if (rule.type === 'geofence_enter' || rule.type === 'geofence_exit' || rule.type === 'geofence_both') {
      for (const zone of rule.zones) {
        const current = zones.get(zone.id) ?? { enter: false, exit: false };
        zones.set(zone.id, {
          enter: current.enter || rule.type === 'geofence_enter' || rule.type === 'geofence_both',
          exit: current.exit || rule.type === 'geofence_exit' || rule.type === 'geofence_both',
        });
      }
    }
  }
  return { overspeed, zones };
}

/** The result of one rule's evaluation: the state to keep, and the alert if it fired. */
interface Outcome { state: RuleState; alert: RuleAlert | null }

const quiet = (state: RuleState): Outcome => ({ state, alert: null });

/**
 * Evaluates one rule against one position.
 *
 * A rule that is not armed at this instant keeps tracking its state but never fires: the grid decides
 * when a rule may raise an alert, not when it may look. That way a rule switched on in the middle of a
 * stop still knows when the stop began.
 */
export function evaluateRule(rule: RuleSpec, previous: RuleState, sample: Sample, ctx: EvalContext): Outcome {
  const armed = ruleArmed(rule, sample.ts, ctx.utcOffsetMinutes);
  const outcome = evaluate(rule, previous, sample, ctx);
  if (!outcome.alert) return outcome;
  return armed ? outcome : quiet(outcome.state);
}

function evaluate(rule: RuleSpec, state: RuleState, sample: Sample, ctx: EvalContext): Outcome {
  switch (rule.type) {
    case 'overspeed': return overspeed(rule, state, sample);
    case 'stop_duration': return stopDuration(rule, state, sample);
    case 'move_duration': return moveDuration(rule, state, sample);
    case 'ignition_duration': return ignitionDuration(rule, state, sample);
    case 'idle_duration': return idleDuration(rule, state, sample);
    case 'ignition_change': return ignitionChange(rule, state, sample);
    case 'movement_start': return movementStart(rule, state, sample);
    case 'geofence_enter':
    case 'geofence_exit':
    case 'geofence_both': return geofence(rule, state, sample);
    case 'poi_stop_duration':
    case 'poi_idle_duration': return poiDuration(rule, state, sample);
    case 'distance': return distance(rule, state, sample, ctx);
    default:
      // The types this engine cannot decide from positions alone (driver, fuel, task, expiry, SOS,
      // offline) are never loaded into it; a code that reaches here fires nothing rather than guessing.
      return quiet(state);
  }
}

/** «تجاوز السرعه»: above the rule's limit for the rule's own duration. */
function overspeed(rule: RuleSpec, state: RuleState, sample: Sample): Outcome {
  const limit = num(rule.params, 'speedLimitKmh');
  if (limit === null) return quiet(state);
  if (sample.speedKmh <= limit) return quiet({ ...state, since: null, alerted: false });
  const since = state.since ?? sample.ts;
  const held = num(rule.params, 'durationSeconds', 0) ?? 0;
  const due = !state.alerted && sample.ts - since >= held * 1000;
  return {
    state: { ...state, since, alerted: state.alerted === true || due },
    alert: due
      ? { ruleId: rule.id, type: rule.type,
          message: alertMessage(rule.type, { speedKmh: sample.speedKmh, limitKmh: limit }),
          data: { speedKmh: sample.speedKmh, limitKmh: limit, durationSeconds: held } }
      : null,
  };
}

/** «مدة التوقف»: not moving for the rule's minutes. */
function stopDuration(rule: RuleSpec, state: RuleState, sample: Sample): Outcome {
  const minutes = num(rule.params, 'stopMinutes') ?? 0;
  if (sample.moving) return quiet({ ...state, since: null, alerted: false, pausedSince: null });
  const since = state.since ?? sample.ts;
  const due = !state.alerted && sample.ts - since >= minutes * MINUTE_MS;
  return {
    state: { ...state, since, alerted: state.alerted === true || due, pausedSince: null },
    alert: due
      ? { ruleId: rule.id, type: rule.type, message: alertMessage(rule.type, { minutes: minutesBetween(since, sample.ts) }),
          data: { minutes } }
      : null,
  };
}

/** «مدة التحرك»: moving for the rule's minutes, with a parking pause short enough not to end it. */
function moveDuration(rule: RuleSpec, state: RuleState, sample: Sample): Outcome {
  const minutes = num(rule.params, 'moveMinutes') ?? 0;
  const parking = num(rule.params, 'parkingMinutes', 0) ?? 0;
  return held(rule, state, sample, sample.moving, !sample.moving, minutes, parking);
}

/** «مدة الخمول»: engine running, vehicle not moving, for the rule's minutes. */
function idleDuration(rule: RuleSpec, state: RuleState, sample: Sample): Outcome {
  // Without the ignition bit an idle rule cannot be told apart from a stop rule, and guessing would
  // raise an idle alert for every parked car. The rule stays quiet until the device reports ignition.
  if (sample.ignition === null) return quiet(state);
  const minutes = num(rule.params, 'idleMinutes') ?? 0;
  const parking = num(rule.params, 'parkingMinutes', 0) ?? 0;
  return held(rule, state, sample, !sample.moving && sample.ignition === true, sample.ignition === false, minutes, parking);
}

/** «مدة الاشتعال»: the ignition on for the rule's minutes. */
function ignitionDuration(rule: RuleSpec, state: RuleState, sample: Sample): Outcome {
  if (sample.ignition === null) return quiet(state);
  const minutes = num(rule.params, 'ignitionMinutes') ?? 0;
  const since = sample.ignition ? (state.since ?? sample.ts) : null;
  const due = since !== null && !state.alerted && sample.ts - since >= minutes * MINUTE_MS;
  return {
    state: { ...state, since, alerted: since !== null && (state.alerted === true || due) },
    alert: due
      ? { ruleId: rule.id, type: rule.type, message: alertMessage(rule.type, { minutes: minutesBetween(since!, sample.ts) }),
          data: { minutes } }
      : null,
  };
}

/**
 * The shape of «مدة التحرك» and «مدة الخمول»: an episode that the opposite condition pauses for up to
 * `parkingMinutes` before it ends it. With no parking allowance a pause ends the episode at once.
 */
function held(
  rule: RuleSpec, state: RuleState, sample: Sample, holding: boolean, paused: boolean, minutes: number, parkingMinutes: number,
): Outcome {
  if (holding) {
    // A pause that has already lasted longer than the rule allows ends the episode even when no
    // position arrived while it was running: the next movement opens a new episode.
    const paused = state.pausedSince !== null && state.pausedSince !== undefined
      && sample.ts - state.pausedSince >= parkingMinutes * MINUTE_MS;
    const since = paused || state.since === null || state.since === undefined ? sample.ts : state.since;
    const alerted = paused ? false : state.alerted === true;
    const due = !alerted && sample.ts - since >= minutes * MINUTE_MS;
    return {
      state: { ...state, since, alerted: alerted || due, pausedSince: null },
      alert: due
        ? { ruleId: rule.id, type: rule.type, message: alertMessage(rule.type, { minutes: minutesBetween(since, sample.ts) }),
            data: { minutes } }
        : null,
    };
  }
  if (!paused || state.since === null || state.since === undefined) {
    return quiet({ ...state, since: null, alerted: false, pausedSince: null });
  }
  const pausedSince = state.pausedSince ?? sample.ts;
  if (parkingMinutes > 0 && sample.ts - pausedSince < parkingMinutes * MINUTE_MS) {
    return quiet({ ...state, pausedSince });
  }
  return quiet({ ...state, since: null, alerted: false, pausedSince: null });
}

/** «الاشتعال داخل المحرك ايقاف / تشغيل»: an edge on the ignition bit, filtered by the rule's state. */
function ignitionChange(rule: RuleSpec, state: RuleState, sample: Sample): Outcome {
  const previous = state.prevIgnition ?? null;
  if (sample.ignition === null) return quiet(state);
  const changed = previous !== null && previous !== sample.ignition;
  const wanted = text(rule.params, 'state') ?? 'all';
  const matches = wanted === 'all' || (wanted === 'on' && sample.ignition) || (wanted === 'off' && !sample.ignition);
  return {
    state: { ...state, prevIgnition: sample.ignition },
    alert: changed && matches
      ? { ruleId: rule.id, type: rule.type, message: alertMessage(rule.type, { on: sample.ignition }),
          data: { ignition: sample.ignition } }
      : null,
  };
}

/** «بداية الحركة»: the vehicle stood still for the rule's minutes, then moved. */
function movementStart(rule: RuleSpec, state: RuleState, sample: Sample): Outcome {
  const minutes = num(rule.params, 'stopMinutes') ?? 0;
  if (!sample.moving) return quiet({ ...state, since: state.since ?? sample.ts, alerted: false });
  const stoodFor = state.since ?? null;
  const due = stoodFor !== null && !state.alerted && sample.ts - stoodFor >= minutes * MINUTE_MS;
  return {
    state: { ...state, since: null, alerted: state.alerted === true || due },
    alert: due
      ? { ruleId: rule.id, type: rule.type,
          message: alertMessage(rule.type, { minutes: minutesBetween(stoodFor!, sample.ts) }),
          data: { stoppedMinutes: minutesBetween(stoodFor!, sample.ts) } }
      : null,
  };
}

/** «حدود جغرافية في» / «خارج» / «في/خارج»: a crossing of one of the rule's own zones. */
function geofence(rule: RuleSpec, state: RuleState, sample: Sample): Outcome {
  const inside = { ...(state.inside ?? {}) };
  let alert: RuleAlert | null = null;
  for (const zone of rule.zones) {
    const now = isInside(zone.fence, sample.lat, sample.lon);
    const before = inside[zone.id];
    inside[zone.id] = now;
    // The first reading of a zone only records where the vehicle is: a vehicle that starts inside a
    // zone has not just entered it. This is the same rule the fixed zone check uses.
    if (before === undefined || before === now || alert) continue;
    const wanted = rule.type === 'geofence_both'
      || (rule.type === 'geofence_enter' && now)
      || (rule.type === 'geofence_exit' && !now);
    if (!wanted) continue;
    alert = {
      ruleId: rule.id, type: rule.type, geofenceId: zone.id,
      message: alertMessage(now ? 'geofence_enter' : 'geofence_exit', { zone: zone.name }),
      data: { zoneId: zone.id, zoneName: zone.name, entered: now },
    };
  }
  return { state: { ...state, inside }, alert };
}

/** «POI - مدة التوقف» / «مدة الخمول»: a stop long enough, close enough to one of the rule's points. */
function poiDuration(rule: RuleSpec, state: RuleState, sample: Sample): Outcome {
  const stop = rule.type === 'poi_stop_duration';
  const minutes = num(rule.params, stop ? 'stopMinutes' : 'idleMinutes') ?? 0;
  const tolerance = num(rule.params, 'toleranceM', 0) ?? 0;
  // An idle rule without the ignition bit cannot tell idle from stopped, so it stays quiet.
  if (!stop && sample.ignition === null) return quiet(state);
  const holding = stop ? !sample.moving : !sample.moving && sample.ignition === true;
  const near = holding ? nearest(rule.pois, sample.lat, sample.lon, tolerance) : null;
  if (!near) return quiet({ ...state, since: null, alerted: false, poiId: null });
  // A stop at a different point of interest is a different episode.
  if (state.poiId !== near.id) return quiet({ ...state, since: sample.ts, alerted: false, poiId: near.id });
  const since = state.since ?? sample.ts;
  const due = !state.alerted && sample.ts - since >= minutes * MINUTE_MS;
  return {
    state: { ...state, since, alerted: state.alerted === true || due, poiId: near.id },
    alert: due
      ? { ruleId: rule.id, type: rule.type,
          message: alertMessage(rule.type, { minutes: minutesBetween(since, sample.ts), poi: near.name }),
          data: { poiId: near.id, poiName: near.name, minutes, toleranceM: tolerance } }
      : null,
  };
}

/** The nearest point of interest within the rule's tolerance, or null. */
function nearest(pois: RulePoi[], lat: number, lon: number, toleranceM: number): RulePoi | null {
  let best: RulePoi | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const poi of pois) {
    const d = distanceMeters(poi.lat, poi.lon, lat, lon);
    if (d <= toleranceM && d < bestDistance) { best = poi; bestDistance = d; }
  }
  return best;
}

/** «مسافة»: the distance covered over the rule's own period, once per period. */
function distance(rule: RuleSpec, state: RuleState, sample: Sample, ctx: EvalContext): Outcome {
  const limitKm = num(rule.params, 'distanceKm');
  const days = num(rule.params, 'periodDays');
  if (limitKm === null || days === null || ctx.periodDistanceM === undefined) return quiet(state);
  const periodEnd = state.periodEnd ? Date.parse(state.periodEnd) : null;
  if (periodEnd !== null && Number.isFinite(periodEnd) && sample.ts < periodEnd) return quiet(state);
  const coveredM = ctx.periodDistanceM;
  if (coveredM < limitKm * 1000) return quiet(state);
  const end = new Date(sample.ts + days * 24 * 60 * MINUTE_MS).toISOString();
  return {
    state: { ...state, periodEnd: end },
    alert: { ruleId: rule.id, type: rule.type,
      message: alertMessage(rule.type, { km: Math.round(coveredM / 1000), limitKm, days }),
      data: { distanceKm: Math.round(coveredM / 1000), limitKm, periodDays: days } },
  };
}

/** The types this engine can decide from positions, with the reason the rest cannot be. */
export const EVALUABLE_TYPES: readonly AlertRuleType[] = [
  'overspeed', 'stop_duration', 'move_duration', 'ignition_duration', 'idle_duration',
  'ignition_change', 'movement_start', 'geofence_enter', 'geofence_exit', 'geofence_both',
  'poi_stop_duration', 'poi_idle_duration', 'distance',
];

export function isEvaluable(type: AlertRuleType): boolean {
  return EVALUABLE_TYPES.includes(type);
}

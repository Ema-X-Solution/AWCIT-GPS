/**
 * Alert rules, as the platform AWCIT compares us with models them.
 *
 * A rule is a name, one of the type codes below, that type's own parameters, the vehicles it
 * watches, the zones it watches, a weekly grid of when it is armed, and the notification settings
 * it carries. This module is the one place that says which types exist, what each type asks for,
 * and whether a given set of parameters is acceptable. The api validates with it, the web form
 * draws itself from it, and the engine reads it, so a type cannot mean one thing in the form and
 * another in the database.
 *
 * Nothing here is language-specific: labels live in the web app's translation files, keyed by the
 * codes below.
 */

/** The twenty-one types, in the platform's order, with the codes the database stores. */
export const ALERT_RULE_TYPE_CODES = [
  'overspeed',
  'stop_duration',
  'offline_duration',
  'move_duration',
  'ignition_duration',
  'idle_duration',
  'ignition_change',
  'movement_start',
  'driver_change',
  'driver_change_permission',
  'fuel',
  'geofence_enter',
  'geofence_exit',
  'geofence_both',
  'custom_event',
  'sos',
  'distance',
  'poi_stop_duration',
  'poi_idle_duration',
  'task_status',
  'device_expiry',
] as const;

export type AlertRuleType = (typeof ALERT_RULE_TYPE_CODES)[number];

/**
 * What a parameter is: a number with its own bounds, one choice out of a fixed list, or a set of
 * rows the account picks (drivers, zones, custom events, points of interest). `source` names the
 * list a `multi` parameter is filled from, so the form knows which endpoint to ask.
 */
export type RuleParamKind = 'number' | 'select' | 'multi';

/**
 * The lists a rule can point at. A type that carries one of these cannot be saved until the account
 * has at least one row in it: a «حدود جغرافية في» rule with no zones watches nothing, and refusing it
 * is kinder than storing a rule that can never fire.
 */
export type RuleListSource = 'drivers' | 'zones' | 'custom_events' | 'poi';

export const RULE_LIST_SOURCES: readonly RuleListSource[] = ['drivers', 'zones', 'custom_events', 'poi'];

export interface RuleParamField {
  key: string;
  kind: RuleParamKind;
  /** Bounds and unit are for `number`; a value outside them is refused, not clamped. */
  min?: number;
  max?: number;
  unit?: 'kph' | 'seconds' | 'minutes' | 'km' | 'days' | 'meters';
  /** The allowed values of a `select`, in the platform's order. */
  options?: readonly string[];
  /** Which list a `multi` parameter draws from. */
  source?: RuleListSource;
  /** The platform asks for it; an empty value is refused. */
  required?: boolean;
}

export interface AlertRuleTypeSpec {
  fields: readonly RuleParamField[];
}

/** A select's choices, as codes. The web app labels them; the database stores the code. */
export const IGNITION_STATES = ['all', 'on', 'off'] as const;
export const FUEL_STATES = ['fill', 'theft'] as const;
export const DRIVER_PERMISSIONS = ['no', 'yes'] as const;
export const TASK_STATUSES = ['new', 'in_progress', 'failed', 'done'] as const;
export const DEVICE_EXPIRY_STATES = ['expired', 'expiring', 'sim_expired', 'sim_expiring'] as const;
export const SOUNDS = ['hint', 'beepbeep'] as const;

const stopMinutes: RuleParamField = { key: 'stopMinutes', kind: 'number', min: 1, max: 100000, unit: 'minutes', required: true };

/**
 * One entry per type. The order of the fields is the order the form draws them in, which is the
 * order the platform asks for them.
 */
export const ALERT_RULE_TYPES: Record<AlertRuleType, AlertRuleTypeSpec> = {
  // «تجاوز السرعه»
  overspeed: {
    fields: [
      { key: 'speedLimitKmh', kind: 'number', min: 1, max: 300, unit: 'kph', required: true },
      { key: 'durationSeconds', kind: 'number', min: 0, max: 86400, unit: 'seconds', required: true },
    ],
  },
  // «مدة التوقف»
  stop_duration: { fields: [stopMinutes] },
  // «المدة الغير متصلة»
  offline_duration: { fields: [{ key: 'offlineMinutes', kind: 'number', min: 1, max: 100000, unit: 'minutes', required: true }] },
  // «مدة التحرك»
  move_duration: {
    fields: [
      { key: 'moveMinutes', kind: 'number', min: 1, max: 100000, unit: 'minutes', required: true },
      { key: 'parkingMinutes', kind: 'number', min: 0, max: 100000, unit: 'minutes' },
    ],
  },
  // «مدة الاشتعال»
  ignition_duration: { fields: [{ key: 'ignitionMinutes', kind: 'number', min: 1, max: 100000, unit: 'minutes', required: true }] },
  // «مدة الخمول»
  idle_duration: {
    fields: [
      { key: 'idleMinutes', kind: 'number', min: 1, max: 100000, unit: 'minutes', required: true },
      { key: 'parkingMinutes', kind: 'number', min: 0, max: 100000, unit: 'minutes' },
    ],
  },
  // «الاشتعال داخل المحرك ايقاف / تشغيل»
  ignition_change: { fields: [{ key: 'state', kind: 'select', options: IGNITION_STATES, required: true }] },
  // «بداية الحركة»
  movement_start: { fields: [stopMinutes] },
  // «تغيير السائق»
  driver_change: { fields: [{ key: 'driverIds', kind: 'multi', source: 'drivers' }] },
  // «إذن تغيير السائق»
  driver_change_permission: { fields: [{ key: 'permission', kind: 'select', options: DRIVER_PERMISSIONS, required: true }] },
  // «وقود (التعبئة / سرقة)»
  fuel: { fields: [{ key: 'fuelState', kind: 'select', options: FUEL_STATES, required: true }] },
  // «حدود جغرافية في» / «خارج» / «في/خارج»
  geofence_enter: { fields: [{ key: 'zoneIds', kind: 'multi', source: 'zones', required: true }] },
  geofence_exit: { fields: [{ key: 'zoneIds', kind: 'multi', source: 'zones', required: true }] },
  geofence_both: { fields: [{ key: 'zoneIds', kind: 'multi', source: 'zones', required: true }] },
  // «أحداث مخصصة»
  custom_event: {
    fields: [
      { key: 'eventIds', kind: 'multi', source: 'custom_events', required: true },
      { key: 'durationSeconds', kind: 'number', min: 0, max: 86400, unit: 'seconds' },
    ],
  },
  // «SOS»: nothing to ask.
  sos: { fields: [] },
  // «مسافة»
  distance: {
    fields: [
      { key: 'distanceKm', kind: 'number', min: 1, max: 1000000, unit: 'km', required: true },
      { key: 'periodDays', kind: 'number', min: 1, max: 3650, unit: 'days', required: true },
    ],
  },
  // «POI - مدة التوقف»
  poi_stop_duration: {
    fields: [
      stopMinutes,
      { key: 'toleranceM', kind: 'number', min: 0, max: 100000, unit: 'meters', required: true },
      { key: 'poiIds', kind: 'multi', source: 'poi', required: true },
    ],
  },
  // «POI - مدة الخمول»
  poi_idle_duration: {
    fields: [
      { key: 'idleMinutes', kind: 'number', min: 1, max: 100000, unit: 'minutes', required: true },
      { key: 'toleranceM', kind: 'number', min: 0, max: 100000, unit: 'meters', required: true },
      { key: 'poiIds', kind: 'multi', source: 'poi', required: true },
    ],
  },
  // «حالة المهمة»
  task_status: { fields: [{ key: 'taskStatuses', kind: 'select', options: TASK_STATUSES, required: true }] },
  // «انتهاء صلاحية الجهاز»
  device_expiry: {
    fields: [
      { key: 'days', kind: 'number', min: 0, max: 3650, unit: 'days', required: true },
      { key: 'expiryState', kind: 'select', options: DEVICE_EXPIRY_STATES, required: true },
    ],
  },
};

/**
 * The lists a type needs before it can be saved. Derived from its fields rather than listed again,
 * so a type and its dependencies cannot drift apart.
 */
export function requiredLists(type: AlertRuleType): RuleListSource[] {
  const sources = ALERT_RULE_TYPES[type].fields
    .map((field) => field.source)
    .filter((source): source is RuleListSource => source !== undefined);
  return [...new Set(sources)];
}

export function isAlertRuleType(value: unknown): value is AlertRuleType {
  return typeof value === 'string' && (ALERT_RULE_TYPE_CODES as readonly string[]).includes(value);
}

/** A rule's parameters, as stored: one entry per field of its type, numbers and lists only. */
export type RuleParams = Record<string, number | string | string[] | undefined>;

export interface ParamCheck {
  ok: boolean;
  /** The fields that failed, so the form can mark them instead of showing one line of text. */
  invalid: string[];
}

/**
 * Whether a set of parameters fits its type. An unknown key is dropped rather than refused: a form
 * that remembers a field the type no longer has should still save, as long as what it does send is
 * right. A `multi` list is only checked for being a list of strings - the ids themselves are
 * checked against the database when the rule is saved.
 */
export function checkRuleParams(type: AlertRuleType, params: RuleParams | null | undefined): ParamCheck {
  const spec = ALERT_RULE_TYPES[type];
  const invalid: string[] = [];
  const source = params ?? {};
  for (const field of spec.fields) {
    const value = source[field.key];
    if (field.kind === 'number') {
      if (value === undefined || value === null || value === '') {
        if (field.required) invalid.push(field.key);
        continue;
      }
      if (typeof value !== 'number' || !Number.isFinite(value)) { invalid.push(field.key); continue; }
      if (field.min !== undefined && value < field.min) invalid.push(field.key);
      if (field.max !== undefined && value > field.max) invalid.push(field.key);
      continue;
    }
    if (field.kind === 'select') {
      if (value === undefined || value === null || value === '') {
        if (field.required) invalid.push(field.key);
        continue;
      }
      if (typeof value !== 'string' || !(field.options ?? []).includes(value)) invalid.push(field.key);
      continue;
    }
    // A list: absent is allowed unless the platform insists on at least one row.
    if (value === undefined || value === null) {
      if (field.required) invalid.push(field.key);
      continue;
    }
    if (!Array.isArray(value) || value.some((v) => typeof v !== 'string') || (field.required && value.length === 0)) {
      invalid.push(field.key);
    }
  }
  return { ok: invalid.length === 0, invalid };
}

/** Only the fields the type asks for, so a rule never stores the leftovers of another type. */
export function cleanRuleParams(type: AlertRuleType, params: RuleParams | null | undefined): RuleParams {
  const out: RuleParams = {};
  for (const field of ALERT_RULE_TYPES[type].fields) {
    const value = params?.[field.key];
    if (value === undefined || value === null || value === '') continue;
    out[field.key] = value;
  }
  return out;
}

/** The weekly grid: seven days, eight three-hour slots, both starting at Sunday 00:00. */
export const SCHEDULE_DAYS = 7;
export const SCHEDULE_SLOTS = 8;
export const SCHEDULE_SLOT_HOURS = [0, 3, 6, 9, 12, 15, 18, 21] as const;

export interface RuleSchedule {
  /** Off means the rule runs all the time; the grid is kept for when it is switched back on. */
  enabled: boolean;
  /** days[day][slot] */
  days: boolean[][];
}

export function emptySchedule(): RuleSchedule {
  return { enabled: false, days: Array.from({ length: SCHEDULE_DAYS }, () => Array.from({ length: SCHEDULE_SLOTS }, () => false)) };
}

/** «دائما»: every day, every slot. */
export function alwaysSchedule(): RuleSchedule {
  return { enabled: true, days: Array.from({ length: SCHEDULE_DAYS }, () => Array.from({ length: SCHEDULE_SLOTS }, () => true)) };
}

/** «أيام العمل»: Sunday to Thursday, the working week in the platform's own region. */
export function workdaysSchedule(): RuleSchedule {
  const days = emptySchedule().days;
  for (let d = 0; d < 5; d += 1) days[d] = Array.from({ length: SCHEDULE_SLOTS }, () => true);
  return { enabled: true, days };
}

/** «عطلة نهاية الاسبوع»: Friday and Saturday. */
export function weekendSchedule(): RuleSchedule {
  const days = emptySchedule().days;
  for (const d of [5, 6]) days[d] = Array.from({ length: SCHEDULE_SLOTS }, () => true);
  return { enabled: true, days };
}

/** Whether a rule is armed at an instant, read in the fleet's own timezone. */
export function scheduleCovers(schedule: RuleSchedule | null | undefined, at: Date, utcOffsetMinutes = 0): boolean {
  if (!schedule || !schedule.enabled) return true;
  const local = new Date(at.getTime() + utcOffsetMinutes * 60_000);
  const day = local.getUTCDay();
  const slot = Math.floor(local.getUTCHours() / 3);
  return schedule.days?.[day]?.[slot] === true;
}

/** The notification defaults the platform starts a new rule with. */
export const DEFAULT_NOTIFICATION_SETTINGS = {
  color: '#000000',
  colorEnabled: true,
  notifyRepeatEnabled: false,
  notifyRepeatMinutes: 30,
  sound: 'hint',
  soundEnabled: true,
  popupEnabled: true,
  popupSeconds: 10,
  pushEnabled: true,
  emailEnabled: false,
  webhookEnabled: false,
  shareEmailEnabled: false,
} as const;

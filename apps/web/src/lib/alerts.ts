import { z } from 'zod';
import {
  ALERT_RULE_TYPES, DEFAULT_NOTIFICATION_SETTINGS, alwaysSchedule, checkRuleParams, cleanRuleParams, emptySchedule,
  weekendSchedule, workdaysSchedule,
  type AlertRuleType, type RuleSchedule,
} from '@awcit/core/browser';
import type { Strings } from '@/lib/i18n';
import type { PageSize } from '@/lib/types';

/** A rule as the api returns it. */
export interface AlertRule {
  id: string;
  name: string;
  type: AlertRuleType;
  enabled: boolean;
  params: Record<string, number | string | string[] | undefined>;
  scheduleEnabled: boolean;
  schedule: RuleSchedule | null;
  color: string;
  colorEnabled: boolean;
  notifyRepeatEnabled: boolean;
  notifyRepeatMinutes: number | null;
  sound: string;
  soundEnabled: boolean;
  popupEnabled: boolean;
  popupSeconds: number;
  pushEnabled: boolean;
  emailEnabled: boolean;
  emails: string | null;
  webhookEnabled: boolean;
  webhookUrl: string | null;
  webhookTitle: string | null;
  shareEmailEnabled: boolean;
  shareEmails: string | null;
  commandEnabled: boolean;
  commandType: string | null;
  deviceIds: string[];
  zoneIds: string[];
  createdAt: string;
  updatedAt: string;
}

/** One event, as the panel, the table and the popup read it. */
export interface AlertEventRow {
  id: string;
  type: AlertRuleType;
  message: string | null;
  speedKmh: number | null;
  occurredAt: string;
  lat: number | null;
  lon: number | null;
  data: Record<string, unknown> | null;
  vehicle: { id: string; name: string; plate: string | null };
  rule: {
    id: string; name: string; color: string;
    /** The rule's own type and parameters, which the value line falls back to when an event carries no
     *  reading of its own. */
    type?: AlertRuleType;
    params?: Record<string, number | string | string[] | undefined> | null;
  } | null;
}

export interface AlertEventsPage {
  rows: AlertEventRow[];
  total: number;
  page: number;
  pageSize: number;
}

/** The events table's own columns, in the platform's order. */
/**
 * The colour an alert draws in when the event carries no rule of its own. The platform paints every
 * type in the one accent, so an event without a rule (overspeed arrives that way) takes the accent
 * rather than a grey that reads as a disabled row.
 */
export const ALERT_ACCENT = '#0AA5CA';

export const EVENT_COLUMNS = ['time', 'device', 'alert', 'type', 'message', 'speed'] as const;
export type EventColumn = (typeof EVENT_COLUMNS)[number];

/** The grid the «جدول» tab draws: seven days, eight three-hour slots from 00:00. */
export const SLOT_LABELS = ['00:00', '03:00', '06:00', '09:00', '12:00', '15:00', '18:00', '21:00'] as const;

/** What the form holds while it is open: everything a rule has except the ids and the timestamps. */
export type RuleDraft = Omit<AlertRule, 'id' | 'createdAt' | 'updatedAt'>;

/** A new rule of a type, with the platform's own defaults: on, black, hint, popup 10s, push on. */
export function emptyRuleDraft(type: AlertRuleType = 'overspeed'): RuleDraft {
  return {
    name: '',
    type,
    enabled: true,
    params: {},
    scheduleEnabled: false,
    schedule: emptySchedule(),
    ...DEFAULT_NOTIFICATION_SETTINGS,
    notifyRepeatMinutes: DEFAULT_NOTIFICATION_SETTINGS.notifyRepeatMinutes,
    emails: null,
    webhookUrl: null,
    webhookTitle: null,
    shareEmails: null,
    commandEnabled: false,
    commandType: null,
    deviceIds: [],
    zoneIds: [],
  };
}

/** An existing rule, as the form holds it. A rule saved before the grid existed opens all-day. */
export function draftFromRule(rule: AlertRule): RuleDraft {
  const { id: _id, createdAt: _c, updatedAt: _u, ...draft } = rule;
  return { ...draft, schedule: rule.schedule ?? emptySchedule(), params: rule.params ?? {} };
}

/** The body the api takes. Only the type's own fields survive in `params`. */
export function ruleToBody(draft: RuleDraft) {
  return {
    ...draft,
    params: cleanRuleParams(draft.type, draft.params),
    schedule: draft.schedule,
    // The zone list belongs to the geofence types; another type sends none, so switching a rule away
    // from a zone type leaves no stale zones behind.
    zoneIds: ALERT_RULE_TYPES[draft.type].fields.some((f) => f.source === 'zones') ? draft.zoneIds : [],
  };
}

/** The three quick buttons over the grid. */
export const SCHEDULE_PRESETS = {
  workdays: workdaysSchedule,
  weekend: weekendSchedule,
  always: alwaysSchedule,
} as const;

/** The type's label, from the shared translation block. */
export function typeLabel(t: Strings, type: AlertRuleType): string {
  return t.alerts.type[type];
}

/** A parameter's label, by its key. A key the strings do not know falls back to the key itself. */
export function paramLabel(t: Strings, key: string): string {
  const labels = t.alerts.params as unknown as Record<string, unknown>;
  const value = labels[key];
  return typeof value === 'string' ? value : key;
}

/** The label of one code out of a select's list (`all`, `on`, `fill`, `new`, ...). */
export function codeLabel(t: Strings, field: string, code: string): string {
  const groups = t.alerts.params as unknown as Record<string, Record<string, string> | undefined>;
  const group = groups[field] ?? groups[selectGroup(field)];
  return group?.[code] ?? code;
}

/** Which block of labels a select's codes live in. */
function selectGroup(field: string): string {
  if (field === 'state') return 'states';
  if (field === 'fuelState') return 'fuels';
  if (field === 'permission') return 'permissions';
  if (field === 'taskStatuses') return 'tasks';
  if (field === 'expiryState') return 'expiry';
  return field;
}

/** «3 أجهزة» / «كل الأجهزة»: what the rules list shows in its devices column. */
export function devicesSummary(t: Strings, count: number): string {
  return count === 0 ? t.alerts.rules.allDevices : t.alerts.rules.count(count);
}

/** An event's row title: the rule's name when it has one, else the type's label. */
export function eventTitle(t: Strings, event: AlertEventRow): string {
  return event.rule?.name?.trim() || typeLabel(t, event.type);
}

/**
 * The value a row shows under the device name. For an overspeed event that is the speed the vehicle
 * was doing, as the platform shows it, falling back to the rule's limit only when the event carries no
 * speed; the duration and count types show the rule's own number.
 */
export function eventValue(t: Strings, event: AlertEventRow): string {
  const params = event.rule?.params ?? {};
  const type = event.rule?.type ?? event.type;
  const num = (key: string): number | null => {
    const value = params[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  };
  const unit = (key: string, code: string) => `${key} ${code}`;
  const minutes = (key: string) => {
    const n = num(key);
    return n == null ? '' : `${n} ${t.alerts.params.minutes}`;
  };
  const count = (key: string) => {
    const value = params[key];
    return Array.isArray(value) ? `${value.length}` : '';
  };

  switch (type) {
    case 'overspeed': {
      // The reading that raised it, as the platform shows it; the rule's limit only stands in when the
      // event carries no speed of its own.
      const measured = event.speedKmh == null ? null : Math.round(event.speedKmh);
      const limit = measured ?? num('speedLimitKmh');
      return limit == null ? '' : unit(String(limit), t.alerts.params.kph);
    }
    case 'stop_duration':
    case 'movement_start':
    case 'poi_stop_duration':
      return minutes('stopMinutes');
    case 'poi_idle_duration':
    case 'idle_duration':
      return minutes('idleMinutes');
    case 'offline_duration':
      return minutes('offlineMinutes');
    case 'move_duration':
      return minutes('moveMinutes');
    case 'ignition_duration':
      return minutes('ignitionMinutes');
    case 'ignition_change': {
      const state = params.state;
      return typeof state === 'string' ? codeLabel(t, 'state', state) : '';
    }
    case 'driver_change':
      return count('driverIds');
    case 'driver_change_permission': {
      const permission = params.permission;
      return typeof permission === 'string' ? codeLabel(t, 'permission', permission) : '';
    }
    case 'fuel': {
      const fuel = params.fuelState;
      return typeof fuel === 'string' ? codeLabel(t, 'fuelState', fuel) : '';
    }
    case 'geofence_enter':
    case 'geofence_exit':
    case 'geofence_both':
      return count('zoneIds');
    case 'distance': {
      const km = num('distanceKm');
      const days = num('periodDays');
      if (km == null) return '';
      return days == null
        ? `${km} ${t.alerts.params.km}`
        : `${km} ${t.alerts.params.km} / ${days} ${t.alerts.params.daysUnit}`;
    }
    case 'task_status': {
      const status = params.taskStatuses;
      return typeof status === 'string' ? codeLabel(t, 'taskStatuses', status) : '';
    }
    case 'device_expiry': {
      const days = num('days');
      const state = params.expiryState;
      const label = typeof state === 'string' ? codeLabel(t, 'expiryState', state) : '';
      return [days == null ? '' : `${days} ${t.alerts.params.daysUnit}`, label].filter(Boolean).join(' · ');
    }
    default:
      break;
  }
  const message = event.message?.trim();
  return message || typeLabel(t, event.type);
}

/** The altitude an event carries, when the position that raised it recorded one. */
export function eventAltitude(event: AlertEventRow): number | null {
  const value = event.data?.altitude ?? event.data?.alt;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * The form's rules, in one schema: the name, the type, and that type's own parameters, which are
 * checked with the same function the api uses. Everything else the dialog holds is typed but not
 * constrained here - a switch is a switch, and the grid is validated by the shape the api stores.
 * A parameter the type does not ask for is dropped rather than refused, so switching type back and
 * forth in the form never blocks a save.
 */
export const ruleSchema = z.object({
  name: z.string().trim().min(1).max(120),
  type: z.string().min(1),
  params: z.record(z.string(), z.unknown()).default({}),
  enabled: z.boolean(),
  scheduleEnabled: z.boolean(),
  schedule: z.any(),
  color: z.string(),
  colorEnabled: z.boolean(),
  notifyRepeatEnabled: z.boolean(),
  notifyRepeatMinutes: z.number().nullable(),
  sound: z.string(),
  soundEnabled: z.boolean(),
  popupEnabled: z.boolean(),
  popupSeconds: z.number(),
  pushEnabled: z.boolean(),
  emailEnabled: z.boolean(),
  emails: z.string().nullable(),
  webhookEnabled: z.boolean(),
  webhookUrl: z.string().nullable(),
  webhookTitle: z.string().nullable(),
  shareEmailEnabled: z.boolean(),
  shareEmails: z.string().nullable(),
  commandEnabled: z.boolean(),
  commandType: z.string().nullable(),
  deviceIds: z.array(z.string()),
  zoneIds: z.array(z.string()),
}).superRefine((value, ctx) => {
  const type = value.type as AlertRuleType;
  if (!ALERT_RULE_TYPES[type]) {
    ctx.addIssue({ code: 'custom', path: ['type'], message: 'required' });
    return;
  }
  const check = checkRuleParams(type, value.params as Record<string, never>);
  for (const field of check.invalid) {
    ctx.addIssue({ code: 'custom', path: ['params', field], message: 'required' });
  }
});

/** What the form holds: the draft, with the type's parameters as free values while they are typed. */
export type RuleFormValues = RuleDraft & { params: Record<string, unknown> };

/** The events table's settings, kept in the user's profile the way the vehicles table's are. */
export interface AlertsTablePrefs {
  columns: EventColumn[];
  sort: EventColumn;
  dir: 'asc' | 'desc';
  pageSize: PageSize;
}

/** Until the operator saves their own: every column, the platform's order, newest first, twenty rows. */
export const DEFAULT_ALERT_PREFS: AlertsTablePrefs = {
  columns: [...EVENT_COLUMNS], sort: 'time', dir: 'desc', pageSize: 20,
};

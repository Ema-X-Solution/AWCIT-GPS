/**
 * What an alert says, in the language the events table shows.
 *
 * The web renders `alerts.message` as it stands (`AlertsTablePage`, the «رسالة» column), so the text is
 * written once, when the alert fires, in Arabic, which is the platform's own language and the wording
 * its type labels already use. The measured values also go into `alerts.data` as numbers, so a later
 * screen can reword the same event in another language without losing what happened.
 *
 * The rule's name is not repeated here: the events table shows it in its own column, read from the rule
 * the alert points at.
 */
import type { AlertRuleType } from '@awcit/core';

export interface MessageValues {
  /** How long the condition held, in whole minutes. */
  minutes?: number;
  /** The speed the vehicle was doing when the rule fired. */
  speedKmh?: number;
  /** The limit the rule was armed with. */
  limitKmh?: number;
  /** The zone a geofence rule watches. */
  zone?: string;
  /** The point of interest a POI rule watches. */
  poi?: string;
  /** The ignition state the vehicle moved to. */
  on?: boolean;
  /** The distance covered, in km, and the limit the rule set. */
  km?: number;
  days?: number;
  /** The distance limit the rule was armed with, in km. */
  limitKm?: number;
  /** A date the alert is about, already formatted dd/mm/yyyy. */
  date?: string;
  /** Whether that date is behind us (an expiry that has already happened) or ahead of us. */
  expired?: boolean;
}

const speed = (v: number): string => `${Math.round(v)} كم/س`;
const mins = (v: number): string => `${v} دقيقه`;

/**
 * One line per type. A type with no wording here is a type the engine does not evaluate, and the
 * caller never asks for it.
 */
export function alertMessage(type: AlertRuleType, v: MessageValues): string {
  switch (type) {
    case 'overspeed':
      return `تجاوز السرعه: السرعه ${speed(v.speedKmh ?? 0)} والحد ${speed(v.limitKmh ?? 0)}`;
    case 'stop_duration':
      return `مدة التوقف: توقف لمدة ${mins(v.minutes ?? 0)}`;
    case 'move_duration':
      return `مدة التحرك: تحرك لمدة ${mins(v.minutes ?? 0)}`;
    case 'ignition_duration':
      return `مدة الاشتعال: الاشتعال مفتوح لمدة ${mins(v.minutes ?? 0)}`;
    case 'idle_duration':
      return `مدة الخمول: خامل لمدة ${mins(v.minutes ?? 0)}`;
    case 'ignition_change':
      return v.on ? 'الاشتعال: تم تشغيل المحرك' : 'الاشتعال: تم ايقاف المحرك';
    case 'movement_start':
      return `بداية الحركة: بدأ التحرك بعد توقف ${mins(v.minutes ?? 0)}`;
    case 'geofence_enter':
      return `حدود جغرافية في: دخل ${v.zone ?? ''}`.trim();
    case 'geofence_exit':
      return `حدود جغرافية خارج: خرج من ${v.zone ?? ''}`.trim();
    case 'geofence_both':
      return `حدود جغرافية في/خارج: ${v.zone ?? ''}`.trim();
    case 'poi_stop_duration':
      return `POI - مدة التوقف: توقف عند ${v.poi ?? ''} لمدة ${mins(v.minutes ?? 0)}`;
    case 'poi_idle_duration':
      return `POI - مدة الخمول: خامل عند ${v.poi ?? ''} لمدة ${mins(v.minutes ?? 0)}`;
    case 'distance':
      return `مسافة: قطع ${v.km ?? 0} كم خلال ${v.days ?? 0} يوم (الحد ${v.limitKm} كم)`;
    // The two the sweeper raises: there is no position to read, so the message says what the sweep saw.
    case 'offline_duration':
      return `المدة الغير متصلة: لا توجد بيانات منذ ${mins(v.minutes ?? 0)}`;
    case 'device_expiry':
      return v.expired
        ? `انتهاء صلاحية الجهاز: شريحة السيارة انتهت في ${v.date ?? ''}`.trim()
        : `انتهاء صلاحية الجهاز: شريحة السيارة تنتهي في ${v.date ?? ''}`.trim();
    default:
      return '';
  }
}

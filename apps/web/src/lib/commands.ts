import { formatTableTime } from './format';
/** The two kinds the screen sends, and the two camera requests whose bytes are known. */
export type CommandKind = 'custom' | 'photo';
export type PhotoSide = 'front' | 'both';

/** The camera requests as they travel on the wire, the same strings the api sends. */
export const PHOTO_PAYLOAD: Record<PhotoSide, string> = { front: 'camreq:1,1', both: 'camreq:1,3' };

/** The states a command can be in, as the log shows them. */
export type CommandStatus = 'sent' | 'queued' | 'delivered' | 'answered' | 'failed';

export interface CommandRow {
  id: string;
  deviceId: string;
  imei: string;
  vehicleName: string | null;
  kind: CommandKind;
  payload: string;
  channel: string;
  status: CommandStatus;
  attempts: number;
  traccarResponse: string | null;
  createdByEmail: string | null;
  createdAt: string;
  /** What the device answered, and when: filled once an answer is matched to this command. */
  replyText: string | null;
  replyAt: string | null;
}

/** The one colour each state gets: green for a command the device took, amber for one still waiting. */
export function statusColor(status: CommandStatus): string {
  if (status === 'answered') return '#1B6FD8';
  if (status === 'sent' || status === 'delivered') return '#0E8A5F';
  if (status === 'queued') return '#B26A00';
  return '#DF1B41';
}

/**
 * The payload this form will send, for the confirmation step.
 *
 * Kept here rather than in the dialog so the confirmation shows the same string the api will put on the
 * wire, including the trim - a confirmation that shows something else is worse than none.
 */
export function previewPayload(kind: CommandKind, text: string, side: PhotoSide): string {
  return kind === 'photo' ? PHOTO_PAYLOAD[side] : text.trim();
}

/** A device row the screen lists and the modal picks from. */
export interface CommandDevice {
  id: string;
  imei: string;
  label: string;
  online: boolean;
  /** The vehicle group the car belongs to; null when it is in none, and the picker says so. */
  group: string | null;
}

/** A saved command text, as the templates tab and the send dialog read it. */
export interface GprsTemplate {
  id: string;
  title: string | null;
  /** `all` for the whole fleet, `devices` for the ones it names. */
  scope: 'all' | 'devices' | string;
  message: string;
  deviceIds: string[];
  createdByEmail: string | null;
  createdAt: string;
  updatedAt: string;
}

/** When a schedule repeats, in the reference's five words. */
export type Recurrence = 'exact' | 'hourly' | 'daily' | 'weekly' | 'monthly';

/** The time block a rule carries: a minute of the hour, a time of day, a weekday set, a day of the month. */
export interface SchedulePlan {
  minute?: number;
  time?: string;
  day?: number;
  days?: Array<{ day: number; time: string }>;
}

/** The states a scheduled command can be in, as the schedule table shows them. */
export type ScheduleStatus = 'pending' | 'running' | 'sent' | 'failed' | 'cancelled';

/** One row of «الجدول»: a command saved with a time. */
export interface ScheduleRow {
  id: string;
  kind: CommandKind;
  text: string | null;
  side: PhotoSide | null;
  channel: string;
  queueWhenOffline: boolean;
  runAt: string;
  recurrence: Recurrence;
  /** The rule's own time block, and the zone its wall-clock times mean. */
  plan: SchedulePlan | null;
  timezone: string | null;
  status: ScheduleStatus;
  lastRunAt: string | null;
  lastError: string | null;
  deviceCount: number;
  createdByEmail: string | null;
  createdAt: string;
}

/** The colour each schedule state gets: amber while it waits, green once it went, red when it failed. */
export function scheduleStatusColor(status: ScheduleStatus): string {
  if (status === 'sent') return '#0E8A5F';
  if (status === 'failed') return '#DF1B41';
  if (status === 'pending' || status === 'running') return '#B26A00';
  return '#6B7485';
}

/**
 * «الجدول في»: the rule as a person reads it, built from the row rather than from the words alone - a
 * schedule that says «باستمرار» has to say at which minute, and a weekly one which days.
 */
export function scheduleSummary(
  row: Pick<ScheduleRow, 'recurrence' | 'runAt' | 'plan' | 'timezone'>,
  c: { recurrence: Record<Recurrence, string>; scheduleMinute: string; scheduleDay: string; weekdays: Record<string, string> },
): string {
  const plan = row.plan ?? {};
  const zone = row.timezone && row.timezone !== 'UTC' ? ` · ${row.timezone}` : '';
  switch (row.recurrence) {
    case 'hourly':
      return `${c.recurrence.hourly} · ${c.scheduleMinute} ${plan.minute ?? 0}`;
    case 'daily':
      return `${c.recurrence.daily} · ${plan.time ?? ''}${zone}`;
    case 'weekly': {
      const days = (plan.days ?? []).map((d) => `${c.weekdays[String(d.day)] ?? d.day} ${d.time}`);
      return `${c.recurrence.weekly} · ${days.join('، ')}${zone}`;
    }
    case 'monthly':
      return `${c.recurrence.monthly} · ${c.scheduleDay} ${plan.day ?? 1} · ${plan.time ?? ''}${zone}`;
    default:
      return formatTableTime(row.runAt);
  }
}

/** What a schedule will put on the wire, from the row it was saved with. */
export function schedulePayload(row: Pick<ScheduleRow, 'kind' | 'text' | 'side'>): string {
  return row.kind === 'photo' ? PHOTO_PAYLOAD[(row.side ?? 'front') as PhotoSide] : (row.text ?? '');
}

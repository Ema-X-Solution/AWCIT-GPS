import { z, type ZodType } from 'zod';
import { zoneParts } from '@/lib/time-zone';
import { formatTableTime } from './format';
import type { PageSize } from './types';

/** The four states, in the platform's order: «مهمة جديدة» first. */
export type TaskStatus = 'new' | 'in_progress' | 'done' | 'failed';
export type TaskPriority = 'low' | 'normal' | 'high';
export type TaskKind = 'pickup_delivery' | 'location';

/** One task as the api returns it. */
export interface Task {
  id: string;
  title: string | null;
  vehicleId: string | null;
  vehicleName: string | null;
  groupId: string | null;
  groupName: string | null;
  invoiceNo: string | null;
  priority: TaskPriority;
  kind: TaskKind;
  pickupAddress: string;
  pickupAt: string | null;
  pickupLat: number | null;
  pickupLon: number | null;
  autoStatus: boolean;
  deliveryAddress: string | null;
  deliveryAt: string | null;
  comment: string | null;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
}

/** One row of the «مجموعات المهام» tab. */
export interface TaskGroup {
  id: string;
  name: string;
  taskCount: number;
  createdAt: string;
  updatedAt: string;
}

export const TASK_STATUSES: TaskStatus[] = ['new', 'in_progress', 'done', 'failed'];
export const TASK_PRIORITIES: TaskPriority[] = ['low', 'normal', 'high'];

/**
 * The chip colours, as the owner named them: a new task is grey, one in progress orange, a finished
 * one green and a failed one red. Solid fills with white text, the way the platform draws its own
 * status chip on the card.
 */
export const STATUS_COLOR: Record<TaskStatus, string> = {
  new: '#8C95A3',
  in_progress: '#F5A623',
  done: '#00AD5C',
  failed: '#E5484D',
};

/** The chip's own words, per language, taken from the translation file the screen reads. */
export function statusLabel(t: { statusNew: string; statusInProgress: string; statusDone: string; statusFailed: string }, status: TaskStatus): string {
  switch (status) {
    case 'new': return t.statusNew;
    case 'in_progress': return t.statusInProgress;
    case 'done': return t.statusDone;
    case 'failed': return t.statusFailed;
  }
}

/** «أفضلية»: the three priorities the platform offers, with its own words. */
export function priorityLabel(t: { priorityLow: string; priorityNormal: string; priorityHigh: string }, priority: TaskPriority): string {
  switch (priority) {
    case 'low': return t.priorityLow;
    case 'high': return t.priorityHigh;
    default: return t.priorityNormal;
  }
}

export interface TaskQuery {
  q?: string;
  vehicleIds?: string[];
  statuses?: TaskStatus[];
  groupIds?: string[];
  limit?: number;
  offset?: number;
}

/** The query string the table sends. Empty filters are left out rather than sent as blanks. */
export function taskQuery(input: TaskQuery): string {
  const params = new URLSearchParams();
  if (input.q?.trim()) params.set('q', input.q.trim());
  if (input.vehicleIds?.length) params.set('vehicleIds', input.vehicleIds.join(','));
  if (input.statuses?.length) params.set('statuses', input.statuses.join(','));
  if (input.groupIds?.length) params.set('groupIds', input.groupIds.join(','));
  if (input.limit) params.set('limit', String(input.limit));
  if (input.offset) params.set('offset', String(input.offset));
  return params.toString();
}

/** The values the form posts, built from the boxes the operator filled. */
export interface TaskDraft {
  title: string;
  vehicleId: string;
  groupId: string;
  invoiceNo: string;
  priority: TaskPriority;
  kind: TaskKind;
  pickupAddress: string;
  pickupAt: string;
  pickupLat: number | null;
  pickupLon: number | null;
  autoStatus: boolean;
  deliveryAddress: string;
  deliveryAt: string;
  comment: string;
  status: TaskStatus;
}

/**
 * The task form's rules: the pickup address is the one field the platform insists on, and it says so
 * in its own words, which is why the message is passed in rather than written here.
 */
export function taskSchema(pickupRequired: string): ZodType<TaskDraft, any, any> {
  return z.object({
    title: z.string(),
    vehicleId: z.string(),
    groupId: z.string(),
    invoiceNo: z.string(),
    priority: z.enum(['low', 'normal', 'high']),
    kind: z.enum(['pickup_delivery', 'location']),
    pickupAddress: z.string().trim().min(1, pickupRequired),
    pickupAt: z.string(),
    pickupLat: z.number().nullable(),
    pickupLon: z.number().nullable(),
    autoStatus: z.boolean(),
    deliveryAddress: z.string(),
    deliveryAt: z.string(),
    comment: z.string(),
    status: z.enum(['new', 'in_progress', 'done', 'failed']),
  });
}

export const EMPTY_DRAFT: TaskDraft = {
  title: '', vehicleId: '', groupId: '', invoiceNo: '', priority: 'normal', kind: 'pickup_delivery',
  pickupAddress: '', pickupAt: '', pickupLat: null, pickupLon: null, autoStatus: false,
  deliveryAddress: '', deliveryAt: '', comment: '', status: 'new',
};

/** A saved task back into the form's boxes. */
export function draftFrom(task: Task): TaskDraft {
  return {
    title: task.title ?? '',
    vehicleId: task.vehicleId ?? '',
    groupId: task.groupId ?? '',
    invoiceNo: task.invoiceNo ?? '',
    priority: task.priority,
    kind: task.kind,
    pickupAddress: task.pickupAddress,
    pickupAt: toInputValue(task.pickupAt),
    pickupLat: task.pickupLat,
    pickupLon: task.pickupLon,
    autoStatus: task.autoStatus,
    deliveryAddress: task.deliveryAddress ?? '',
    deliveryAt: toInputValue(task.deliveryAt),
    comment: task.comment ?? '',
    status: task.status,
  };
}

/** The body the api takes. An empty id means «none», which is sent as null. */
export function toTaskBody(draft: TaskDraft) {
  return {
    title: draft.title,
    vehicleId: draft.vehicleId || null,
    groupId: draft.groupId || null,
    invoiceNo: draft.invoiceNo,
    priority: draft.priority,
    kind: draft.kind,
    pickupAddress: draft.pickupAddress,
    pickupAt: draft.pickupAt ? new Date(draft.pickupAt).toISOString() : null,
    pickupLat: draft.pickupLat,
    pickupLon: draft.pickupLon,
    autoStatus: draft.autoStatus,
    deliveryAddress: draft.deliveryAddress,
    deliveryAt: draft.deliveryAt ? new Date(draft.deliveryAt).toISOString() : null,
    comment: draft.comment,
    status: draft.status,
  };
}

/** A datetime-local box wants `YYYY-MM-DDTHH:mm` in local time, not the api's ISO string. */
export function toInputValue(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = zoneParts(d);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** The card and the table print the time the way the rest of the app prints dates: 24-12-2026 13:41,
 *  latin digits and a 24-hour clock whatever the language, never a locale's own 12-hour form. */
export function formatTaskTime(iso: string | null): string {
  if (!iso) return '';
  return formatTableTime(iso).slice(0, 16);
}

/** The page the table asks for, as the api's own two parameters. */
export function pageWindow(page: number, pageSize: PageSize): { limit: number; offset: number } {
  return { limit: pageSize, offset: (page - 1) * pageSize };
}

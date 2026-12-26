import { platformTime } from '@awcit/core';
import { Prisma } from '@awcit/db';
import { PICKUP_REQUIRED, TASK_PRIORITIES, TASK_STATUSES, type TaskPriority, type TaskSortKey, type TaskStatus } from './tasks.dto';

/** A task row with the two names the table and the card draw. */
export type TaskWithNames = Prisma.TaskGetPayload<{ include: { vehicle: true; group: true } }>;

/** What one row of the tasks screen is. */
export interface TaskView {
  id: string;
  title: string | null;
  vehicleId: string | null;
  vehicleName: string | null;
  groupId: string | null;
  groupName: string | null;
  invoiceNo: string | null;
  priority: TaskPriority;
  kind: 'pickup_delivery' | 'location';
  pickupAddress: string;
  pickupAt: Date | null;
  pickupLat: number | null;
  pickupLon: number | null;
  autoStatus: boolean;
  deliveryAddress: string | null;
  deliveryAt: Date | null;
  comment: string | null;
  status: TaskStatus;
  createdAt: Date;
  updatedAt: Date;
}

/** An empty field is NULL, never an empty string: a cleared box must not read as a value. */
export function cleanOptional(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** The pickup address as it is stored, and the refusal the platform makes when it is empty. */
export function cleanPickup(value: string | null | undefined): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) throw new Error(PICKUP_REQUIRED);
  return trimmed;
}

/** A time the form sends as an ISO string, or NULL. */
export function cleanTime(value: string | null | undefined): Date | null {
  if (value === undefined || value === null || value === '') return null;
  // A string with a zone is an instant; a wall-clock string is the platform's clock, not the
  // process's. The CSV import takes the second kind, so this is where a server in another zone
  // would otherwise store a different moment than the one the operator typed.
  return platformTime(value);
}

/** The search looks in the title, the invoice number and the pickup address. */
export function tasksWhere(query: { q?: string; vehicleIds?: string[]; statuses?: TaskStatus[]; groupIds?: string[] }): Prisma.TaskWhereInput {
  const and: Prisma.TaskWhereInput[] = [];
  const text = query.q?.trim();
  if (text) {
    and.push({
      OR: [
        { title: { contains: text, mode: 'insensitive' } },
        { invoiceNo: { contains: text, mode: 'insensitive' } },
        { pickupAddress: { contains: text, mode: 'insensitive' } },
        { deliveryAddress: { contains: text, mode: 'insensitive' } },
      ],
    });
  }
  if (query.vehicleIds?.length) and.push({ vehicleId: { in: query.vehicleIds } });
  if (query.statuses?.length) and.push({ status: { in: query.statuses } });
  if (query.groupIds?.length) and.push({ groupId: { in: query.groupIds } });
  return and.length ? { AND: and } : {};
}

/** The newest first unless the table's settings asked otherwise; the id breaks ties. */
export function tasksOrderBy(sort?: TaskSortKey, dir?: 'asc' | 'desc'): Prisma.TaskOrderByWithRelationInput[] {
  const direction = dir ?? 'desc';
  switch (sort) {
    case 'vehicle': return [{ vehicle: { name: direction } }, { createdAt: 'desc' }, { id: direction }];
    case 'title': return [{ title: direction }, { createdAt: 'desc' }, { id: direction }];
    case 'status': return [{ status: direction }, { createdAt: 'desc' }, { id: direction }];
    case 'priority': return [{ priority: direction }, { createdAt: 'desc' }, { id: direction }];
    case 'invoiceNo': return [{ invoiceNo: direction }, { createdAt: 'desc' }, { id: direction }];
    case 'createdAt': return [{ createdAt: direction }, { id: direction }];
    default: return [{ createdAt: direction }, { id: direction }];
  }
}

/** One row as the screen reads it. */
export function toTaskView(row: TaskWithNames): TaskView {
  return {
    id: row.id,
    title: row.title,
    vehicleId: row.vehicleId,
    vehicleName: row.vehicle?.name ?? null,
    groupId: row.groupId,
    groupName: row.group?.name ?? null,
    invoiceNo: row.invoiceNo,
    priority: row.priority as TaskPriority,
    kind: row.kind as 'pickup_delivery' | 'location',
    pickupAddress: row.pickupAddress,
    pickupAt: row.pickupAt,
    pickupLat: row.pickupLat,
    pickupLon: row.pickupLon,
    autoStatus: row.autoStatus,
    deliveryAddress: row.deliveryAddress,
    deliveryAt: row.deliveryAt,
    comment: row.comment,
    status: row.status as TaskStatus,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * The labels the file may carry, in Arabic and English, mapped to the codes stored here. The
 * platform's own export writes the Arabic labels, so a file it produced imports without editing.
 */
const STATUS_BY_LABEL: Record<string, TaskStatus> = {
  'مهمة جديدة': 'new', 'new': 'new', 'new task': 'new',
  'المهمة قيد التقدم': 'in_progress', 'قيد التقدم': 'in_progress', 'in progress': 'in_progress', 'in_progress': 'in_progress',
  'تمت المهمة': 'done', 'تمت': 'done', 'done': 'done', 'completed': 'done',
  'فشلت المهمة': 'failed', 'فشلت': 'failed', 'failed': 'failed',
};

const PRIORITY_BY_LABEL: Record<string, TaskPriority> = {
  'أولوية منخفضة': 'low', 'منخفضة': 'low', 'low': 'low',
  'أولوية عادية': 'normal', 'عادية': 'normal', 'normal': 'normal', 'medium': 'normal',
  'أولوية عالية': 'high', 'عالية': 'high', 'high': 'high',
};

/** The header names a file may use, per column, in the two languages the platform exports. */
const HEADER_ALIASES: Record<string, string[]> = {
  title: ['العنوان', 'عنوان المهمة', 'title', 'task', 'name'],
  vehicle: ['جهاز', 'الجهاز', 'device', 'vehicle'],
  status: ['الحالة', 'status', 'state'],
  priority: ['أفضلية', 'الأفضلية', 'priority'],
  invoiceNo: ['رقم الفاتورة', 'invoice', 'invoice no', 'invoice_no'],
  pickupAddress: ['عنوان الاستلام', 'pickup address', 'pickup_address'],
  pickupAt: ['وقت الاستلام', 'pickup time', 'pickup_at'],
  deliveryAddress: ['عنوان التسليم', 'delivery address', 'delivery_address'],
  deliveryAt: ['موعد التسليم', 'delivery time', 'delivery_at'],
  comment: ['تعليق', 'الملاحظات', 'comment', 'notes'],
  group: ['مجموعة المهام', 'المجموعة', 'group'],
};

export interface ParsedTaskRow {
  title: string | null;
  vehicleName: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  invoiceNo: string | null;
  pickupAddress: string;
  pickupAt: Date | null;
  deliveryAddress: string | null;
  deliveryAt: Date | null;
  comment: string | null;
  groupName: string | null;
}

export interface ParsedTaskFile {
  rows: ParsedTaskRow[];
  errors: { line: number; message: string }[];
}

/** One CSV line into cells, honouring quotes, doubled quotes and commas inside them. */
export function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { cells.push(cell); cell = ''; }
    else cell += ch;
  }
  cells.push(cell);
  return cells.map((c) => c.trim());
}

/** Which column of the file each field sits in, from the header row. */
function headerMap(header: string[]): Record<string, number> {
  const map: Record<string, number> = {};
  header.forEach((name, index) => {
    const clean = name.replace(/^\uFEFF/, '').trim().toLowerCase();
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (map[field] === undefined && aliases.some((a) => a.toLowerCase() === clean)) map[field] = index;
    }
  });
  return map;
}

/**
 * The file as rows. Without a header («خريطة الجدول» off) the columns are the platform's export
 * order: العنوان، جهاز، الحالة، أفضلية، رقم الفاتورة، عنوان الاستلام، وقت الاستلام، عنوان التسليم،
 * موعد التسليم، تعليق.
 */
export function parseTaskCsv(csv: string, hasHeader: boolean): ParsedTaskFile {
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length === 0) return { rows: [], errors: [] };
  const columns = hasHeader
    ? headerMap(splitCsvLine(lines[0]))
    : { title: 0, vehicle: 1, status: 2, priority: 3, invoiceNo: 4, pickupAddress: 5, pickupAt: 6, deliveryAddress: 7, deliveryAt: 8, comment: 9 };
  const body = hasHeader ? lines.slice(1) : lines;
  const rows: ParsedTaskRow[] = [];
  const errors: { line: number; message: string }[] = [];

  body.forEach((line, index) => {
    const lineNo = index + (hasHeader ? 2 : 1);
    const cells = splitCsvLine(line);
    const at = (field: string) => {
      const column = columns[field];
      return column === undefined ? '' : (cells[column] ?? '').trim();
    };
    const pickupAddress = at('pickupAddress');
    if (!pickupAddress) {
      errors.push({ line: lineNo, message: PICKUP_REQUIRED });
      return;
    }
    const statusLabel = at('status');
    const priorityLabel = at('priority');
    const pickupAt = cleanTime(at('pickupAt'));
    const deliveryAt = cleanTime(at('deliveryAt'));
    if (statusLabel && !STATUS_BY_LABEL[statusLabel]) errors.push({ line: lineNo, message: `حالة غير معروفة: ${statusLabel}` });
    if (priorityLabel && !PRIORITY_BY_LABEL[priorityLabel]) errors.push({ line: lineNo, message: `أفضلية غير معروفة: ${priorityLabel}` });
    rows.push({
      title: cleanOptional(at('title')),
      vehicleName: cleanOptional(at('vehicle')),
      status: STATUS_BY_LABEL[statusLabel] ?? 'new',
      priority: PRIORITY_BY_LABEL[priorityLabel] ?? 'normal',
      invoiceNo: cleanOptional(at('invoiceNo')),
      pickupAddress,
      pickupAt,
      deliveryAddress: cleanOptional(at('deliveryAddress')),
      deliveryAt,
      comment: cleanOptional(at('comment')),
      groupName: cleanOptional(at('group')),
    });
  });
  return { rows, errors };
}

export const KNOWN_STATUSES = TASK_STATUSES;
export const KNOWN_PRIORITIES = TASK_PRIORITIES;

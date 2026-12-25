import { Transform, Type } from 'class-transformer';
import {
  IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength,
} from 'class-validator';
import { toStringList } from '../common/query-transformers';
import { MAX_OFFSET } from '../common/validators';

/** The four states, in the platform's own order: «مهمة جديدة» first. */
export const TASK_STATUSES = ['new', 'in_progress', 'done', 'failed'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** «أفضلية»: «أولوية منخفضة / عادية / عالية». */
export const TASK_PRIORITIES = ['low', 'normal', 'high'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

/** The segmented control: «Pick up / Delivery», or «Location» on its own. */
export const TASK_KINDS = ['pickup_delivery', 'location'] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

/** The one refusal the platform's own form makes, in clean Arabic instead of its raw key. */
export const PICKUP_REQUIRED = 'عنوان الاستلام مطلوب';

/**
 * One task as the form sends it.
 *
 * Only the pickup address is required: the platform refuses exactly that field and accepts the rest
 * empty, so a task can be a note on a car with a place and nothing else. An empty string is the
 * form's way of saying «nothing», and is stored as NULL rather than as a blank value.
 */
export class SaveTaskDto {
  @IsOptional() @IsString() @MaxLength(200) title?: string | null;
  @IsOptional() @IsUUID('all') vehicleId?: string | null;
  @IsOptional() @IsUUID('all') groupId?: string | null;
  @IsOptional() @IsString() @MaxLength(60) invoiceNo?: string | null;
  @IsOptional() @IsIn(TASK_PRIORITIES as unknown as string[]) priority?: TaskPriority;
  @IsOptional() @IsIn(TASK_KINDS as unknown as string[]) kind?: TaskKind;

  @IsString({ message: PICKUP_REQUIRED })
  @MinLength(1, { message: PICKUP_REQUIRED })
  @MaxLength(500)
  pickupAddress!: string;

  @IsOptional() @IsISO8601({ strict: true }) pickupAt?: string | null;
  @IsOptional() @IsNumber() @Min(-90) @Max(90) pickupLat?: number | null;
  @IsOptional() @IsNumber() @Min(-180) @Max(180) pickupLon?: number | null;
  @IsOptional() @IsBoolean() autoStatus?: boolean;

  @IsOptional() @IsString() @MaxLength(500) deliveryAddress?: string | null;
  @IsOptional() @IsISO8601({ strict: true }) deliveryAt?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) comment?: string | null;

  /** Set by the edit form's «الحالة»; a new task always starts as «مهمة جديدة». */
  @IsOptional() @IsIn(TASK_STATUSES as unknown as string[]) status?: TaskStatus;
}

/** PATCH /tasks/:id/status: the card's own status change. */
export class SetTaskStatusDto {
  @IsIn(TASK_STATUSES as unknown as string[]) status!: TaskStatus;
}

/** The columns the table sorts by; they are the table's own keys, not database names. */
export const TASK_SORT_KEYS = ['title', 'vehicle', 'status', 'priority', 'invoiceNo', 'createdAt'] as const;
export type TaskSortKey = (typeof TASK_SORT_KEYS)[number];

/** GET /tasks: the search, the two filters, the sort and a page. */
export class TasksQuery {
  @IsOptional() @IsString() @MaxLength(200) q?: string;
  /** «يختار جهاز...»: the cars the table keeps. */
  @IsOptional() @Transform(toStringList) @IsArray() @IsUUID('all', { each: true }) vehicleIds?: string[];
  /** «يختار الحالة...»: the states the table keeps. */
  @IsOptional() @Transform(toStringList) @IsArray() @IsIn(TASK_STATUSES as unknown as string[], { each: true }) statuses?: TaskStatus[];
  @IsOptional() @Transform(toStringList) @IsArray() @IsUUID('all', { each: true }) groupIds?: string[];
  @IsOptional() @IsIn(TASK_SORT_KEYS as unknown as string[]) sort?: TaskSortKey;
  @IsOptional() @IsIn(['asc', 'desc']) dir?: 'asc' | 'desc';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_OFFSET) offset?: number;
}

/** «مجموعة المهام»: one field, the title. */
export class SaveTaskGroupDto {
  @IsString({ message: 'العنوان مطلوب' })
  @MinLength(1, { message: 'العنوان مطلوب' })
  @MaxLength(200)
  name!: string;
}

/** POST /tasks/import: the file's text and the «خريطة الجدول» switch. */
export class ImportTasksDto {
  /** The CSV body, read in the browser and sent as text. */
  @IsString() @MinLength(1) csv!: string;
  /** «خريطة الجدول»: the file's first row is a header naming its columns. */
  @IsOptional() @IsBoolean() hasHeader?: boolean;
  /** Every row that fails is reported rather than stopping the file; the caller reads `errors`. */
  @IsOptional() @IsBoolean() skipInvalid?: boolean;
}

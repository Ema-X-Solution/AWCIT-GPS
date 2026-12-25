import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString,
  IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf,
} from 'class-validator';
import { RECURRENCES, Recurrence } from './schedule.logic';
import { MAX_OFFSET } from '../common/validators';

/**
 * The two kinds the first phase sends: a free-text command, and the camera request.
 *
 * The reference platform also offers a video request and a scheduled command. Neither is here: a video
 * request has no agreed wire format for our devices, and scheduling is a feature of its own. The screen
 * offers exactly what the server can send, so a kind that would fail is not a button that fails.
 */
export const COMMAND_KINDS = ['custom', 'photo'] as const;
export type CommandKind = (typeof COMMAND_KINDS)[number];

/**
 * Which camera. The reference offers front, rear and both; we send the two whose bytes are known -
 * `camreq:1,1` for the front camera and `camreq:1,3` for both. The rear camera's own request is not
 * invented here: a wrong byte sequence is a command the device may act on differently.
 */
export const PHOTO_SIDES = ['front', 'both'] as const;
export type PhotoSide = (typeof PHOTO_SIDES)[number];

export const DEVICES_REQUIRED = 'اختر جهازًا واحدًا على الأقل';
export const TEXT_REQUIRED = 'نص الأمر مطلوب';
export const SIDE_REQUIRED = 'اختر الكاميرا';

/** One send, for one or many devices: the modal sends to everything it was given. */
export class SendCommandDto {
  @IsArray({ message: DEVICES_REQUIRED })
  @ArrayNotEmpty({ message: DEVICES_REQUIRED })
  // A bound, not a policy: the screen's own «اختر الكل» is the fleet, and a fleet is far below this.
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  deviceIds!: string[];

  @IsIn(COMMAND_KINDS as unknown as string[])
  kind!: CommandKind;

  /** The free text of a `custom` command, exactly as it will be written to the device. */
  @ValidateIf((o: SendCommandDto) => o.kind === 'custom')
  @IsString({ message: TEXT_REQUIRED })
  @MinLength(1, { message: TEXT_REQUIRED })
  @MaxLength(200)
  text?: string;

  @ValidateIf((o: SendCommandDto) => o.kind === 'photo')
  @IsIn(PHOTO_SIDES as unknown as string[], { message: SIDE_REQUIRED })
  side?: PhotoSide;

  /**
   * «الإرسال التلقائي عند الاتصال»: when the device is not connected, keep the command until it
   * connects instead of refusing it. On unless the operator turns it off, which is how the reference
   * behaves and what the owner asked for.
   */
  @IsOptional() @IsBoolean() queueWhenOffline?: boolean;
}

/**
 * The columns the log can be ordered by, as the screen's own header keys. The reference sorts by the
 * five it draws arrows on; `when` is its default, newest first.
 */
export const COMMAND_SORT_KEYS = ['when', 'attempts', 'status', 'command', 'link'] as const;
export type CommandSortKey = (typeof COMMAND_SORT_KEYS)[number];

/** GET /commands: the log, newest first, optionally for one device, in the order the header asked for. */
export class CommandsQuery {
  @IsOptional() @IsUUID('all') deviceId?: string;
  @IsOptional() @IsIn(COMMAND_SORT_KEYS as unknown as string[]) sort?: CommandSortKey;
  @IsOptional() @IsIn(['asc', 'desc']) dir?: 'asc' | 'desc';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_OFFSET) offset?: number;
}

export const TIME_REQUIRED = 'وقت الجدول مطلوب';

/**
 * «إضافة الجدول الزمني»: the same command a direct send takes, plus when it is due and how often.
 *
 * The command is frozen on the row at creation - the operator sees the exact text on the schedule before
 * it is saved, and the schedule sends that text and nothing else.
 */
export class CreateScheduleDto {
  @IsArray({ message: DEVICES_REQUIRED })
  @ArrayNotEmpty({ message: DEVICES_REQUIRED })
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  deviceIds!: string[];

  @IsIn(COMMAND_KINDS as unknown as string[])
  kind!: CommandKind;

  @ValidateIf((o: CreateScheduleDto) => o.kind === 'custom')
  @IsString({ message: TEXT_REQUIRED })
  @MinLength(1, { message: TEXT_REQUIRED })
  @MaxLength(200)
  text?: string;

  @ValidateIf((o: CreateScheduleDto) => o.kind === 'photo')
  @IsIn(PHOTO_SIDES as unknown as string[], { message: SIDE_REQUIRED })
  side?: PhotoSide;

  @IsOptional() @IsBoolean() queueWhenOffline?: boolean;

  /** The exact time it is due, for «الوقت بالضبط» only: an ISO instant the screen built. */
  @ValidateIf((o: CreateScheduleDto) => o.recurrence === 'exact' || (o.recurrence as string) === 'once')
  @IsDateString({ strict: true }, { message: TIME_REQUIRED })
  runAt?: string;

  @IsIn(RECURRENCES as unknown as string[])
  recurrence!: Recurrence;

  /** hourly: the minute of the hour, 1-59. Every hour at that minute, for good. */
  @ValidateIf((o: CreateScheduleDto) => o.recurrence === 'hourly')
  @Type(() => Number) @IsInt({ message: TIME_REQUIRED }) @Min(1) @Max(59)
  minute?: number;

  /** daily and monthly: `HH:MM` on the operator's clock. */
  @ValidateIf((o: CreateScheduleDto) => o.recurrence === 'daily' || o.recurrence === 'monthly')
  @Matches(/^([01]?\d|2[0-3]):[0-5]\d$/, { message: TIME_REQUIRED })
  time?: string;

  /** monthly: the day of the month, 1-31 (clamped to a shorter month). */
  @ValidateIf((o: CreateScheduleDto) => o.recurrence === 'monthly')
  @Type(() => Number) @IsInt({ message: TIME_REQUIRED }) @Min(1) @Max(31)
  day?: number;

  /** weekly: the weekdays and the time each one fires at. */
  @ValidateIf((o: CreateScheduleDto) => o.recurrence === 'weekly')
  @IsArray({ message: TIME_REQUIRED }) @ArrayNotEmpty({ message: TIME_REQUIRED }) @ArrayMaxSize(7)
  days?: Array<{ day: number; time: string }>;

  /** The zone the wall-clock times are written in, as the operator's own browser reports it. */
  @IsOptional() @IsString() @MaxLength(64)
  timezone?: string;
}

/** GET /commands/schedules: the schedule table, soonest first. */
export class SchedulesQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_OFFSET) offset?: number;
}

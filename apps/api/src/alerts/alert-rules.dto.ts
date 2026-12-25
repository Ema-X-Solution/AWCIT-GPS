import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID,
  Matches, Max, MaxLength, Min, MinLength,
} from 'class-validator';
import { ALERT_RULE_TYPE_CODES, DEVICE_EXPIRY_STATES, DRIVER_PERMISSIONS, FUEL_STATES, IGNITION_STATES, SOUNDS, TASK_STATUSES } from '@awcit/core';
import type { AlertRuleType } from '@awcit/core';

const TYPES = ALERT_RULE_TYPE_CODES as unknown as string[];
const HEX = /^#[0-9a-fA-F]{6}$/;
/** Several addresses in one field, separated by semicolons, as the platform's own hint says. */
const ADDRESSES = /^[^;@\s]+@[^;@\s]+\.[^;@\s]+(\s*;\s*[^;@\s]+@[^;@\s]+\.[^;@\s]+)*$/;
/** A webhook the ingest may call: http(s) only, no credentials in the URL. Whether it resolves to
 * a public address is checked again at call time in the ingest, where DNS answers are pinned. */
const WEBHOOK_URL = /^https?:\/\/[^\s/@:]+(:\d{1,5})?(\/[^\s]*)?$/;

/**
 * The six-tab form, as one body. Every field the form can send is here; which of them a given type
 * actually uses is decided by `params` (see packages/core/src/alert-rules.ts), and the service
 * refuses a parameter set that does not fit its type.
 */
export class AlertRuleDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsIn(TYPES) type!: AlertRuleType;
  @IsOptional() @IsBoolean() enabled?: boolean;
  /** That type's fields: numbers, one code out of a list, or ids of drivers/zones/events/POIs. */
  @IsOptional() @IsObject() params?: Record<string, unknown>;
  /** { enabled, days: boolean[7][8] } - the weekly grid from the «جدول» tab. */
  @IsOptional() @IsObject() schedule?: Record<string, unknown>;
  /** The vehicles the rule watches; empty means the whole fleet, as the platform's empty list does. */
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(2000) @IsUUID('all', { each: true }) deviceIds?: string[];
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(2000) @IsUUID('all', { each: true }) zoneIds?: string[];

  @IsOptional() @Matches(HEX) color?: string;
  @IsOptional() @IsBoolean() colorEnabled?: boolean;
  @IsOptional() @IsBoolean() notifyRepeatEnabled?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(1440) notifyRepeatMinutes?: number | null;
  @IsOptional() @IsIn(SOUNDS as unknown as string[]) sound?: string;
  @IsOptional() @IsBoolean() soundEnabled?: boolean;
  @IsOptional() @IsBoolean() popupEnabled?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(120) popupSeconds?: number;
  @IsOptional() @IsBoolean() pushEnabled?: boolean;
  @IsOptional() @IsBoolean() emailEnabled?: boolean;
  @IsOptional() @Matches(ADDRESSES) emails?: string | null;
  @IsOptional() @IsBoolean() webhookEnabled?: boolean;
  @IsOptional() @Matches(WEBHOOK_URL) @MaxLength(500) webhookUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(120) webhookTitle?: string | null;
  @IsOptional() @IsBoolean() shareEmailEnabled?: boolean;
  @IsOptional() @Matches(ADDRESSES) shareEmails?: string | null;

  @IsOptional() @IsBoolean() commandEnabled?: boolean;
  @IsOptional() @IsIn(['photo', '']) commandType?: string | null;
}

/** Every field optional: the form sends what changed, and the row keeps the rest. */
export class UpdateAlertRuleDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @IsIn(TYPES) type?: AlertRuleType;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsObject() params?: Record<string, unknown>;
  @IsOptional() @IsObject() schedule?: Record<string, unknown>;
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(2000) @IsUUID('all', { each: true }) deviceIds?: string[];
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(2000) @IsUUID('all', { each: true }) zoneIds?: string[];

  @IsOptional() @Matches(HEX) color?: string;
  @IsOptional() @IsBoolean() colorEnabled?: boolean;
  @IsOptional() @IsBoolean() notifyRepeatEnabled?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(1440) notifyRepeatMinutes?: number | null;
  @IsOptional() @IsIn(SOUNDS as unknown as string[]) sound?: string;
  @IsOptional() @IsBoolean() soundEnabled?: boolean;
  @IsOptional() @IsBoolean() popupEnabled?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(120) popupSeconds?: number;
  @IsOptional() @IsBoolean() pushEnabled?: boolean;
  @IsOptional() @IsBoolean() emailEnabled?: boolean;
  @IsOptional() @Matches(ADDRESSES) emails?: string | null;
  @IsOptional() @IsBoolean() webhookEnabled?: boolean;
  @IsOptional() @Matches(WEBHOOK_URL) @MaxLength(500) webhookUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(120) webhookTitle?: string | null;
  @IsOptional() @IsBoolean() shareEmailEnabled?: boolean;
  @IsOptional() @Matches(ADDRESSES) shareEmails?: string | null;

  @IsOptional() @IsBoolean() commandEnabled?: boolean;
  @IsOptional() @IsIn(['photo', '']) commandType?: string | null;
}

/** The green switch in the rules list, on its own. */
export class AlertRuleEnabledDto {
  @IsBoolean() enabled!: boolean;
}

/** The rules list's own filters, plus the events table's. */
export class AlertEventsQuery {
  /** A comma-separated list of vehicle ids, the way the «مع الأجهزة» filter sends them. */
  @IsOptional() @IsString() vehicles?: string;
  /** ISO dates or datetimes; the day is read in the fleet's own zone by the screen before it is sent. */
  @IsOptional() @IsString() from?: string;
  @IsOptional() @IsString() to?: string;
  @IsOptional() @IsString() @MaxLength(120) q?: string;
  /** occurredAt | device | rule | type | message | speed */
  @IsOptional() @IsIn(['occurredAt', 'device', 'rule', 'type', 'message', 'speed']) sort?: string;
  @IsOptional() @IsIn(['asc', 'desc']) dir?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) pageSize?: number;
}

/** The checkbox selection's bulk delete. */
export class DeleteAlertsDto {
  @IsArray() @ArrayUnique() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids!: string[];
}

/** What the rules list's «يختار النوع...» and the form's select lists offer. */
export class RuleOptionValues {
  static readonly ignition = IGNITION_STATES;
  static readonly fuel = FUEL_STATES;
  static readonly permission = DRIVER_PERMISSIONS;
  static readonly task = TASK_STATUSES;
  static readonly expiry = DEVICE_EXPIRY_STATES;
}

export class RuleListQuery {
  @IsOptional() @IsString() @MaxLength(120) q?: string;
  @IsOptional() @IsIn(TYPES) type?: string;
  /** Comma-separated vehicle ids: a rule shows when it watches any of them. */
  @IsOptional() @IsString() vehicles?: string;
}

/** GET /alerts: the newest events, for one vehicle or one type. */
export class LatestAlertsQuery {
  @IsOptional() @Transform(({ value }) => value || undefined) @IsUUID('all') vehicleId?: string;
  @IsOptional() @Transform(({ value }) => value || undefined) @IsIn([...new Set([...TYPES, 'overspeed', 'geofence_enter', 'geofence_exit'])]) type?: AlertRuleType;
}

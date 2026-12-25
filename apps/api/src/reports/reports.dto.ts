import { Type } from 'class-transformer';
import { MAX_REPORT_VEHICLES } from './report-limits';
import {
  ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength,
} from 'class-validator';
import { IsOmittable } from '../common/validators';

/** The six export shapes the form offers, by the reference's own names. */
export const FORMAT_KEYS = ['html', 'json', 'xls', 'xlsx', 'pdf', 'pdf-landscape'] as const;

export class GenerateReportDto {
  @IsInt() @Min(1) @Max(1000)
  typeId!: number;

  @IsOmittable() @IsISO8601({ strict: true })
  from?: string;

  @IsOmittable() @IsISO8601({ strict: true })
  to?: string;

  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(MAX_REPORT_VEHICLES) @IsUUID('4', { each: true })
  vehicleIds!: string[];

  @IsOptional() @IsInt() @Min(1) @Max(400)
  speedLimit?: number;

  @IsOptional() @IsBoolean()
  skipEmpty?: boolean;

  @IsOptional() @IsBoolean()
  addresses?: boolean;

  @IsOptional() @IsBoolean()
  zonesInstead?: boolean;

  /** Weekday numbers as JS counts them (0 = Sunday); empty means every day. */
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true })
  weekdays?: number[];


  /** The geofences the report is about. Empty means every visible one. */
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_REPORT_VEHICLES) @IsUUID('4', { each: true })
  geofenceIds?: string[];

  /** The shortest stop that counts as a stop, in minutes. Absent keeps the report's own default. */
  @IsOptional() @IsInt() @Min(1) @Max(1440)
  minStopMinutes?: number;

  /** The extra columns the output carries, by key: driver, plate, trailer. */
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(40, { each: true })
  metaColumns?: string[];

  @IsOptional() @IsIn(['ar', 'en'])
  lang?: 'ar' | 'en';

  @IsOptional() @IsString() @MaxLength(64)
  tz?: string;

  @IsOptional() @IsString() @MaxLength(120)
  title?: string;

  @IsIn(FORMAT_KEYS as unknown as string[])
  format!: string;

  /** Set when the file came from a saved row, so the log can point at it. */
  @IsOptional() @IsUUID()
  savedReportId?: string;
}

export class SavedReportDto {
  @IsString() @MinLength(1) @MaxLength(120)
  name!: string;

  @IsInt() @Min(1) @Max(1000)
  typeId!: number;

  @IsIn(FORMAT_KEYS as unknown as string[])
  format!: string;

  @IsOptional() @IsISO8601({ strict: true })
  fromAt?: string | null;

  @IsOptional() @IsISO8601({ strict: true })
  toAt?: string | null;

  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(MAX_REPORT_VEHICLES) @IsUUID('4', { each: true })
  vehicleIds!: string[];

  @IsOptional() @IsInt() @Min(1) @Max(400)
  speedLimit?: number | null;

  @IsOptional() @IsBoolean()
  skipEmpty?: boolean;

  @IsOptional() @IsBoolean()
  addresses?: boolean;

  @IsOptional() @IsBoolean()
  zonesInstead?: boolean;


  /** The geofences the report is about. Empty means every visible one. */
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_REPORT_VEHICLES) @IsUUID('4', { each: true })
  geofenceIds?: string[];

  /** The shortest stop that counts as a stop, in minutes. Absent keeps the report's own default. */
  @IsOptional() @IsInt() @Min(1) @Max(1440)
  minStopMinutes?: number;

  /** The extra columns the output carries, by key: driver, plate, trailer. */
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(40, { each: true })
  metaColumns?: string[];

  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(254, { each: true })
  emails?: string[];

  @IsOptional() @IsIn(['none', 'daily', 'weekly', 'monthly'])
  schedule?: string;

  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  scheduleTime?: string | null;

  @IsOptional() @IsInt() @Min(0) @Max(31) @Type(() => Number)
  scheduleDay?: number | null;
}

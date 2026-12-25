import { Transform, Type } from 'class-transformer';
import { ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { toStringList } from '../common/query-transformers';
import { STATE_KEYS } from '../vehicles/status-options';
import { IsOmittable, MAX_AGE_MINUTES, MAX_AGE_SECONDS } from '../common/validators';

export class CreateVehicleGroupDto {
  @IsString() @MinLength(1) @MaxLength(60) name!: string;
  /** Vehicles that join the group right away; empty creates an empty group. */
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) vehicleIds?: string[];
}

export class RenameVehicleGroupDto {
  @IsString() @MinLength(1) @MaxLength(60) name!: string;
}

/**
 * The group's forwarding settings: «الجهة/الشركة» and the switch that sends its vehicles to PB.
 *
 * Both are optional so the screen can save one without the other - the switch is a single tap and must
 * not have to resend the label. `entity: null` clears the label; an empty string is treated the same
 * way rather than stored as a blank that looks like a value.
 */
export class UpdateVehicleGroupSettingsDto {
  @IsOptional() @IsString() @MaxLength(60) entity?: string | null;
  @IsOmittable() @IsBoolean() electronEnabled?: boolean;
}

export class SetGroupMembersDto {
  /** The full membership after the call. */
  @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) vehicleIds!: string[];
}

/** GET /vehicles/groups: search, "with devices" (vehicleIds), "has devices" and size filters. */
export class VehicleGroupsQuery {
  @IsOptional() @IsString() @MaxLength(60) q?: string;
  @IsOptional() @IsIn(['with', 'without']) hasMembers?: 'with' | 'without';
  @IsOptional() @Transform(toStringList) @IsArray() @IsUUID('all', { each: true }) vehicleIds?: string[];
  /** How many vehicles the group holds in all, the platform's "device count" filter. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) minVehicles?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxVehicles?: number;

  /**
   * The vehicle filter the map and the list use. Sending any of it makes each group
   * report how many of its vehicles match, and drops the groups with none.
   */
  @IsOptional() @Transform(toStringList) @IsArray() @IsIn(STATE_KEYS as string[], { each: true }) state?: string[];
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_AGE_SECONDS) seenFromSeconds?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_AGE_SECONDS) seenToSeconds?: number;
  /** Minutes, like the list: contact within the last N minutes. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_AGE_MINUTES) online?: number;
  /** Minutes: last contact M minutes ago or earlier. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_AGE_MINUTES) offline?: number;
  /** The platform sends grouped=1 with the filter call; the answer is always grouped. */
  @IsOptional() @IsString() grouped?: string;
}

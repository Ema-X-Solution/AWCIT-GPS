import { Transform, Type } from 'class-transformer';
import { ArrayUnique, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, MinLength, Min } from 'class-validator';
import { toStringList } from '../common/query-transformers';
import { STATE_KEYS } from '../vehicles/status-options';

export class CreateVehicleGroupDto {
  @IsString() @MinLength(1) @MaxLength(60) name!: string;
  /** Vehicles that join the group right away; empty creates an empty group. */
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) vehicleIds?: string[];
}

export class RenameVehicleGroupDto {
  @IsString() @MinLength(1) @MaxLength(60) name!: string;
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
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) seenFromSeconds?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) seenToSeconds?: number;
  /** Minutes, like the list: contact within the last N minutes. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) online?: number;
  /** Minutes: last contact M minutes ago or earlier. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) offline?: number;
  /** The platform sends grouped=1 with the filter call; the answer is always grouped. */
  @IsOptional() @IsString() grouped?: string;
}

import { Transform } from 'class-transformer';
import { ArrayUnique, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { toStringList } from '../common/query-transformers';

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

/** GET /vehicles/groups: search, "with devices" (vehicleIds) and "has devices" filters. */
export class VehicleGroupsQuery {
  @IsOptional() @IsString() @MaxLength(60) q?: string;
  @IsOptional() @IsIn(['with', 'without']) hasMembers?: 'with' | 'without';
  @IsOptional() @Transform(toStringList) @IsArray() @IsUUID('all', { each: true }) vehicleIds?: string[];
}

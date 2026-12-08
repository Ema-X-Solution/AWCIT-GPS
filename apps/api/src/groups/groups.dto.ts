import { ArrayUnique, IsArray, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateGroupDto {
  @IsString() @MinLength(1) @MaxLength(60) name!: string;
  /** Vehicles that start in the group; empty creates an empty group. */
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) vehicleIds?: string[];
}

export class UpdateGroupDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(60) name?: string;
  /** Full replacement of the membership when sent. */
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) vehicleIds?: string[];
}

export class GroupVehiclesDto {
  @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) vehicleIds!: string[];
}

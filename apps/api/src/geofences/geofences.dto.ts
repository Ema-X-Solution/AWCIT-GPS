import { ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsLatitude, IsLongitude, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { GeofenceShape } from './geofence-shape';

export class FencePointDto {
  @IsLatitude() lat!: number;
  @IsLongitude() lon!: number;
}

export class GeofenceDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @IsIn(['polygon', 'circle']) shape: GeofenceShape = 'polygon';
  @Matches(/^#[0-9a-fA-F]{6}$/) color = '#7d7d7d';
  @IsOptional() @IsBoolean() visible?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(300) speedLimitKmh?: number | null;
  @IsOptional() @IsLatitude() centerLat?: number | null;
  @IsOptional() @IsLongitude() centerLon?: number | null;
  @IsOptional() @IsNumber() @Min(10) @Max(100000) radiusM?: number | null;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => FencePointDto) polygon?: FencePointDto[] | null;
  @IsOptional() @IsBoolean() alertOnEnter?: boolean;
  @IsOptional() @IsBoolean() alertOnExit?: boolean;
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) vehicleIds?: string[];
  /** The zone group the zone belongs to; null takes it out of any group. */
  @IsOptional() @IsUUID('all') groupId?: string | null;
}

export class UpdateGeofenceDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsIn(['polygon', 'circle']) shape?: GeofenceShape;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) color?: string;
  @IsOptional() @IsBoolean() visible?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(300) speedLimitKmh?: number | null;
  @IsOptional() @IsLatitude() centerLat?: number | null;
  @IsOptional() @IsLongitude() centerLon?: number | null;
  @IsOptional() @IsNumber() @Min(10) @Max(100000) radiusM?: number | null;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => FencePointDto) polygon?: FencePointDto[] | null;
  @IsOptional() @IsBoolean() alertOnEnter?: boolean;
  @IsOptional() @IsBoolean() alertOnExit?: boolean;
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) vehicleIds?: string[];
  /** The zone group the zone belongs to; null takes it out of any group. */
  @IsOptional() @IsUUID('all') groupId?: string | null;
}

export class VisibilityDto {
  @IsBoolean() visible!: boolean;
}

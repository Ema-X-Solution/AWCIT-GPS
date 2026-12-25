import { IsArray, IsBoolean, IsISO8601, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { IsOmittable } from '../common/validators';

/** GET /shares: the links of one vehicle, and a search. */
export class SharesQuery {
  @IsOptional() @Transform(({ value }) => value || undefined) @IsUUID('all') vehicleId?: string;
  @IsOptional() @IsString() @MaxLength(120) q?: string;
}

export class CreateShareDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  /** The last day the link works; nothing means it does not expire. */
  @IsOptional() @IsISO8601({ strict: true }) expiresAt?: string | null;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @IsOptional() @IsString() @MaxLength(500) emails?: string | null;
  /** The devices tab: every vehicle the link covers. */
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) vehicleIds?: string[];
  /** The geofences tab: every zone the link draws. */
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) geofenceIds?: string[];
  /** The landmarks tab: every point the link shows. */
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) landmarkIds?: string[];
  /** The roads tab: every line the link draws. */
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) roadIds?: string[];
}

export class UpdateShareDto {
  @IsOmittable() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @IsOptional() @IsString() @MaxLength(500) emails?: string | null;
  @IsOptional() @IsISO8601({ strict: true }) expiresAt?: string | null;
  /** The active checkbox: off stops the link without removing the row. */
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) vehicleIds?: string[];
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) geofenceIds?: string[];
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) landmarkIds?: string[];
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) roadIds?: string[];
}

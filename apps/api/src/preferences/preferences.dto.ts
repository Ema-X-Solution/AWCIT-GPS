import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsInt, IsOptional, IsString } from 'class-validator';

/** The vehicles table settings. Unknown keys and unknown columns are dropped, not rejected. */
export class VehiclesTableDto {
  @IsOptional() @IsArray() columns?: unknown[];
  @IsOptional() @IsString() sort?: string;
  @IsOptional() @IsString() dir?: string;
  @IsOptional() @Type(() => Number) @IsInt() pageSize?: number;
}

/** The map's widget apps. Unknown widget keys are dropped, not rejected. */
export class WidgetsDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsArray() picked?: unknown[];
  @IsOptional() @IsArray() order?: unknown[];
}

/** The events table's settings. Unknown keys and unknown columns are dropped, not rejected. */
export class AlertsTableDto {
  @IsOptional() @IsArray() columns?: unknown[];
  @IsOptional() @IsString() sort?: string;
  @IsOptional() @IsString() dir?: string;
  @IsOptional() @Type(() => Number) @IsInt() pageSize?: number;
}

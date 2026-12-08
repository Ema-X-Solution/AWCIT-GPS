import { Type } from 'class-transformer';
import { IsArray, IsInt, IsOptional, IsString } from 'class-validator';

/** The vehicles table settings. Unknown keys and unknown columns are dropped, not rejected. */
export class VehiclesTableDto {
  @IsOptional() @IsArray() columns?: unknown[];
  @IsOptional() @IsString() sort?: string;
  @IsOptional() @IsString() dir?: string;
  @IsOptional() @Type(() => Number) @IsInt() pageSize?: number;
}

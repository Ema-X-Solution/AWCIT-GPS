import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PageQuery } from '../common/pagination';

export const SENSOR_SORTS = ['name', 'template', 'createdAt'] as const;
export type SensorSort = (typeof SENSOR_SORTS)[number];

/** GET /vehicles/:id/sensors */
export class VehicleSensorsQuery extends PageQuery {
  @IsOptional() @IsIn(SENSOR_SORTS) sort?: SensorSort;
}

export class CreateVehicleSensorDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @IsOptional() @IsString() @MaxLength(80) template?: string | null;
}

export class UpdateVehicleSensorDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(80) template?: string | null;
}

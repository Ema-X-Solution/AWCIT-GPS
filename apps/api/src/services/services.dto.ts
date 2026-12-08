import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PageQuery } from '../common/pagination';

/** Sort keys of the maintenance table, mapped in vehicle-services.service.ts. */
export const SERVICE_SORTS = ['name', 'expiresAt', 'createdAt'] as const;
export type ServiceSort = (typeof SERVICE_SORTS)[number];

/** GET /vehicles/:id/services */
export class VehicleServicesQuery extends PageQuery {
  @IsOptional() @IsIn(SERVICE_SORTS) sort?: ServiceSort;
}

export class CreateVehicleServiceDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  /** Date the service runs out, "YYYY-MM-DD"; empty means it never does. */
  @IsOptional() @IsString() expiresAt?: string | null;
}

export class UpdateVehicleServiceDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsString() expiresAt?: string | null;
}

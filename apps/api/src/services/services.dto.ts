import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PageQuery } from '../common/pagination';

/** Sort keys of the maintenance table, mapped in vehicle-services.service.ts. */
export const SERVICE_SORTS = ['name', 'expiresAt', 'createdAt'] as const;
export type ServiceSort = (typeof SERVICE_SORTS)[number];

/** What the expiry is measured against, the platform's three choices. */
export const EXPIRY_TYPES = ['odometer', 'date', 'engineHours'] as const;

/** GET /vehicles/:id/services */
export class VehicleServicesQuery extends PageQuery {
  @IsOptional() @IsIn(SERVICE_SORTS) sort?: ServiceSort;
}

/** The add/edit dialog. Every field is optional except the name, as in the platform. */
export class VehicleServiceFieldsDto {
  @IsOptional() @IsIn(EXPIRY_TYPES) expiryType?: (typeof EXPIRY_TYPES)[number];
  @IsOptional() @IsString() @MaxLength(60) period?: string | null;
  @IsOptional() @IsString() @MaxLength(60) lastServiceAt?: string | null;
  @IsOptional() @IsString() @MaxLength(60) departureEventCapture?: string | null;
  @IsOptional() @IsBoolean() renewAfterExpiry?: boolean;
  @IsOptional() @IsBoolean() allowExpiredValue?: boolean;
  @IsOptional() @IsString() @MaxLength(2000) description?: string | null;
  @IsOptional() @IsString() @MaxLength(120) email?: string | null;
}

export class CreateVehicleServiceDto extends VehicleServiceFieldsDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  /** Date the service runs out, "YYYY-MM-DD"; empty means it never does. */
  @IsOptional() @IsString() expiresAt?: string | null;
}

export class UpdateVehicleServiceDto extends VehicleServiceFieldsDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsString() expiresAt?: string | null;
}

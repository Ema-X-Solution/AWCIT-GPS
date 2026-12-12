import { IsBoolean, IsOptional, IsString, IsUUID, Matches } from 'class-validator';

export class CreateDeviceDto {
  @Matches(/^\d{15}$/, { message: 'IMEI must be 15 digits' }) imei!: string;
  @IsOptional() @IsString() model?: string;
  @IsOptional() @IsString() protocol?: string;
  @IsOptional() @IsUUID() vehicleId?: string;
}

export class UpdateDeviceDto {
  @IsOptional() @IsString() model?: string;
  /** Switching a device off takes its vehicle out of the active ones (the "inactive" state). */
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsUUID() vehicleId?: string | null;
}

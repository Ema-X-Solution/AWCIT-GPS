import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * One «تهيئة»: a device, the APN configuration it is prepared with, and the APN's own three fields.
 *
 * Every field is optional here so the service, not the validator, decides what a missing one means:
 * the panel shows the platform's own wording under the field, and a 400 from the validator would say
 * it in a shape the panel cannot place. Only the device and the configuration are required; the APN
 * name, user and password may be left empty.
 */
export class CreateDeviceConfigDto {
  @IsOptional() @IsString() @MaxLength(64) deviceId?: string;
  @IsOptional() @IsString() @MaxLength(64) configId?: string;
  @IsOptional() @IsString() @MaxLength(120) apnName?: string | null;
  @IsOptional() @IsString() @MaxLength(120) apnUsername?: string | null;
  /** Write-only: encrypted before it reaches the database, and never returned by any route. */
  @IsOptional() @IsString() @MaxLength(120) apnPassword?: string | null;
}

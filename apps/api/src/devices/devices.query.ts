import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { MAX_OFFSET } from '../common/validators';

/**
 * The page a caller may ask for.
 *
 * The route used to answer with the whole fleet: 3,423 devices, 5,648,164 bytes, 3,423 ms for a caller
 * that asked about one IMEI. A page is what makes the route usable; the cap is what stops one request
 * from doing that again, whatever the caller sends.
 */
export const DEFAULT_DEVICES_LIMIT = 500;
export const MAX_DEVICES_LIMIT = 1000;

export class ListDevicesQuery {
  /** The exact identifier. It is unique, so a match is one device, never a fleet. */
  @IsOptional() @IsString() @MaxLength(32) @Matches(/^\S+$/, { message: 'imei must be a single identifier with no spaces' })
  imei?: string;

  /** The vehicle the device is fitted to. */
  @IsOptional() @IsUUID()
  vehicleId?: string;

  /** How many rows. Above the cap the cap is used, never an error: a caller asking for too much still gets an answer. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  limit?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_OFFSET)
  offset?: number;

  /**
   * Whether the caller asked to page. A plain `GET /devices` keeps the array the devices page reads
   * today, still bounded by the default cap; asking for a limit or an offset asks for the envelope with
   * the total, which an array cannot carry.
   */
  get paged(): boolean {
    return this.limit !== undefined || this.offset !== undefined;
  }

  /** The rows this request may take. */
  get take(): number {
    return Math.min(this.limit ?? DEFAULT_DEVICES_LIMIT, MAX_DEVICES_LIMIT);
  }

  get skip(): number {
    return this.offset ?? 0;
  }
}

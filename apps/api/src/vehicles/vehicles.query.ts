import { Transform, Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

/** The statuses the list can filter on. Must stay in step with VehicleStatus in common/vehicle-status.ts. */
export const VEHICLE_STATUSES = ['moving', 'idle', 'stopped', 'offline'] as const;
export type VehicleStatusFilter = (typeof VEHICLE_STATUSES)[number];

/** Sortable columns. "status" is derived per row, so it cannot be sorted in SQL yet. */
export const VEHICLE_SORTS = ['name', 'lastPositionAt', 'speedKmh', 'createdAt'] as const;
export type VehicleSort = (typeof VEHICLE_SORTS)[number];

/** "moving,idle" and "?status=moving&status=idle" both arrive as a string list. */
const toStringList = ({ value }: { value: unknown }): string[] | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const raw = Array.isArray(value) ? value : String(value).split(',');
  const list = raw.map((v) => String(v).trim()).filter(Boolean);
  return list.length ? list : undefined;
};

const toBoolean = ({ value }: { value: unknown }): unknown => {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  const text = String(value).toLowerCase();
  if (['true', '1', 'yes'].includes(text)) return true;
  if (['false', '0', 'no'].includes(text)) return false;
  return value; // anything else is rejected by @IsBoolean
};

/**
 * Query of GET /vehicles. Every field is optional, so the map's plain
 * `GET /vehicles` keeps returning the whole list. All of it maps onto the URL,
 * which is how the screen remembers a filter.
 */
export class ListVehiclesQuery {
  /** Multi-select status filter. Empty means every status. */
  @IsOptional() @Transform(toStringList) @IsArray() @IsIn(VEHICLE_STATUSES, { each: true })
  status?: VehicleStatusFilter[];

  /** Only vehicles in any of these groups. */
  @IsOptional() @Transform(toStringList) @IsArray() @IsUUID('all', { each: true })
  groupIds?: string[];

  /** Only vehicles that are in no group at all. Ignored when groupIds is set. */
  @IsOptional() @Transform(toBoolean) @IsBoolean()
  ungrouped?: boolean;

  /** Age of the last contact, in minutes: "من" of the from/to range. 0 = right now. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  lastContactMinutesFrom?: number;

  /** Age of the last contact, in minutes: "إلى" of the from/to range. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  lastContactMinutesTo?: number;

  @IsOptional() @IsIn(VEHICLE_SORTS)
  sort?: VehicleSort;

  @IsOptional() @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';

  /** Page number, 1-based. Sending page or pageSize switches the response to the paged envelope. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200)
  pageSize?: number;

  /** Free text over the vehicle name and plate. */
  @IsOptional() @IsString() @MaxLength(80)
  q?: string;
}

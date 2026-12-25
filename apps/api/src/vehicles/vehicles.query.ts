import { Transform, Type } from 'class-transformer';
import { IsArray, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { toStringList } from '../common/query-transformers';
import { STATE_KEYS } from './status-options';
import { MAX_AGE_MINUTES, MAX_AGE_SECONDS } from '../common/validators';

/** Sort keys the table accepts, mapped to columns in vehicles.sql.ts. */
export const TABLE_SORTS = ['name', 'plate', 'status', 'speedKmh', 'lastSeen', 'simExpires', 'group', 'imei'] as const;
export type TableSort = (typeof TABLE_SORTS)[number];

export const PAGE_SIZES = [20, 100, 200] as const;
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_EXPORT_ROWS = 50_000;

/** The filter shared by the live list, the table and the export. Every field maps onto the URL. */
export class VehicleFilterQuery {
  /**
   * The filter: any of the ten options of the platform's filter, OR-ed together.
   * This is the filter, not the row badge the response calls "status".
   */
  @IsOptional() @Transform(toStringList) @IsArray() @IsIn(STATE_KEYS, { each: true })
  state?: string[];

  /** Seconds since the last position: the "من" of the last-contact range. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_AGE_SECONDS)
  seenFromSeconds?: number;

  /** Seconds since the last position: the "إلى" of the last-contact range. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_AGE_SECONDS)
  seenToSeconds?: number;

  /**
   * Minutes. The platform's own last-contact fields, both in minutes and AND-ed:
   * online=N keeps the vehicles contacted within the last N minutes,
   * offline=M keeps the ones last contacted M minutes ago or earlier.
   */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_AGE_MINUTES)
  online?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_AGE_MINUTES)
  offline?: number;

  /** A group id, or "none" for the vehicles that are in no group. */
  @IsOptional() @Matches(/^(none|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/, {
    message: 'groupId must be a group id or "none"',
  })
  groupId?: string;

  /** Free text over the name, plate, IMEI and owner. */
  @IsOptional() @IsString() @MaxLength(60)
  q?: string;
}

/** GET /vehicles: the live feed behind the map and the floating list. */
export class ListVehiclesQuery extends VehicleFilterQuery {
  /** "live" trims every row to the fields the map draws. */
  @IsOptional() @IsIn(['live'])
  fields?: 'live';

  @IsOptional() @IsIn(TABLE_SORTS)
  sort?: TableSort;

  @IsOptional() @IsIn(['asc', 'desc'])
  dir?: 'asc' | 'desc';

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000)
  page?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200)
  pageSize?: number;
}

/** GET /vehicles/table: the paged, sorted table. */
export class VehicleTableQuery extends VehicleFilterQuery {
  @IsOptional() @IsIn(TABLE_SORTS)
  sort: TableSort = 'name';

  @IsOptional() @IsIn(['asc', 'desc'])
  dir: 'asc' | 'desc' = 'asc';

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000)
  page: number = 1;

  @IsOptional() @Type(() => Number) @IsIn(PAGE_SIZES as unknown as number[])
  pageSize: number = DEFAULT_PAGE_SIZE;
}

/** GET /vehicles/export.csv: the same filter and sort, no paging, chosen columns. */
export class VehicleExportQuery extends VehicleFilterQuery {
  @IsOptional() @IsIn(TABLE_SORTS)
  sort: TableSort = 'name';

  @IsOptional() @IsIn(['asc', 'desc'])
  dir: 'asc' | 'desc' = 'asc';

  /** Column keys, in the order the file should carry them. */
  @IsOptional() @Transform(toStringList) @IsArray() @IsString({ each: true })
  columns?: string[];

  @IsOptional() @IsIn(['ar', 'en'])
  lang: 'ar' | 'en' = 'ar';
}

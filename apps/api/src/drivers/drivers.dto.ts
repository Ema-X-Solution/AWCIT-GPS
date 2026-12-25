import { Transform, Type } from 'class-transformer';
import {
  ArrayUnique, IsArray, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf,
} from 'class-validator';
import { toStringList } from '../common/query-transformers';
import { MAX_OFFSET } from '../common/validators';

/** The two messages the platform's own form shows, kept word for word. */
export const NAME_REQUIRED = 'حقل الاسم مطلوب';
export const EMAIL_INVALID = 'البريد الإلكترونى يجب أن يكون عنوان بريد إلكتروني صالحًا';

/**
 * One driver as the form sends it.
 *
 * Only the name is required: the platform's screen accepts an empty RFID card, phone, email and note,
 * and accepts a driver with no car at all. An empty string is the form's way of saying "nothing", so
 * it is stored as NULL rather than as an empty string that would print as a blank cell either way but
 * could never be told apart from a value nobody typed.
 */
export class SaveDriverDto {
  @IsString({ message: NAME_REQUIRED })
  @MinLength(1, { message: NAME_REQUIRED })
  @MaxLength(120)
  name!: string;

  @IsOptional() @IsString() @MaxLength(60) rfid?: string | null;
  @IsOptional() @IsString() @MaxLength(40) phone?: string | null;
  // An empty email is "no email", not an invalid one: the platform accepts a blank field.
  @ValidateIf((o: SaveDriverDto) => o.email !== undefined && o.email !== null && o.email !== '')
  @IsEmail({}, { message: EMAIL_INVALID })
  @MaxLength(120)
  email?: string | null;

  @IsOptional() @IsString() @MaxLength(500) description?: string | null;

  /** The cars this driver is on, as the form's «الاجهزة» list sends them. */
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) vehicleIds?: string[];
}

/**
 * The columns the settings dialog offers for the filter and the sort. They are the table's own keys,
 * so the browser sends what it draws instead of a database name.
 */
export const DRIVER_SORT_KEYS = ['name', 'currentVehicle', 'rfid', 'phone', 'email', 'description', 'nationalId'] as const;
export type DriverSortKey = (typeof DRIVER_SORT_KEYS)[number];

/** GET /drivers: the search box, the «مع الأجهزة» filter, the sort the settings chose, and a page. */
export class DriversQuery {
  @IsOptional() @IsString() @MaxLength(120) q?: string;
  /** «عمود الفلتر الافتراضي»: the one column the search box looks in. Absent searches every text column. */
  @IsOptional() @IsIn(DRIVER_SORT_KEYS as unknown as string[]) field?: DriverSortKey;
  /** The column the settings sort by, and its direction; the platform's default is the name, ascending. */
  @IsOptional() @IsIn(DRIVER_SORT_KEYS as unknown as string[]) sort?: DriverSortKey;
  @IsOptional() @IsIn(['asc', 'desc']) dir?: 'asc' | 'desc';
  /** «مع الأجهزة»: only the drivers who are on at least one of these cars. */
  @IsOptional() @Transform(toStringList) @IsArray() @IsUUID('all', { each: true }) vehicleIds?: string[];
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_OFFSET) offset?: number;
}

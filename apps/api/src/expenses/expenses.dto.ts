import { Type } from 'class-transformer';
import { IsIn, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength } from 'class-validator';
import { PageQuery } from '../common/pagination';

export const EXPENSE_SORTS = ['spentAt', 'name', 'total', 'createdAt'] as const;
export type ExpenseSort = (typeof EXPENSE_SORTS)[number];

/** GET /vehicles/:id/expenses */
export class VehicleExpensesQuery extends PageQuery {
  @IsOptional() @IsIn(EXPENSE_SORTS) sort?: ExpenseSort;
  /** First day to include, "YYYY-MM-DD". */
  @IsOptional() @IsString() from?: string;
  /** Last day to include, "YYYY-MM-DD". */
  @IsOptional() @IsString() to?: string;
  @IsOptional() @IsUUID() typeId?: string;
}

/** The fields the add and edit dialogs share, all optional on an edit. */
export class ExpenseFieldsDto {
  /** Day the money was spent, "YYYY-MM-DD"; empty leaves it undated. */
  @IsOptional() @IsString() spentAt?: string | null;
  @IsOptional() @IsUUID() typeId?: string | null;
  @IsOptional() @IsString() @MaxLength(120) supplier?: string | null;
  @IsOptional() @IsString() @MaxLength(120) buyer?: string | null;
  @IsOptional() @IsString() @MaxLength(60) invoiceNumber?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
}

export class CreateVehicleExpenseDto extends ExpenseFieldsDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) quantity!: number;
  /** The total is never sent: the api multiplies quantity by this cost. */
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) unitCost!: number;
}

export class UpdateVehicleExpenseDto extends ExpenseFieldsDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) quantity?: number;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) unitCost?: number;
}

/** The type catalog the dialog picks from. */
export class CreateExpenseTypeDto {
  @IsString() @MinLength(1) @MaxLength(60) name!: string;
}

export class UpdateExpenseTypeDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(60) name?: string;
}

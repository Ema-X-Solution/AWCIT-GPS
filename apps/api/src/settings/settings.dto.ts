import { IsString, Matches } from 'class-validator';

export class UpdateCurrencyDto {
  /** ISO 4217 code of the money the platform counts in. */
  @IsString() @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a three letter code' }) currency!: string;
}

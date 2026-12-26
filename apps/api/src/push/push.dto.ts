import { Type } from 'class-transformer';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUrl, ValidateNested } from 'class-validator';

/** The two keys a browser generates for its own subscription. */
export class PushKeysDto {
  @IsString() @IsNotEmpty() p256dh!: string;
  @IsString() @IsNotEmpty() auth!: string;
}

/**
 * What a browser sends once it has subscribed.
 *
 * `endpoint` is the installation's address at its push service and is the identity of the row: the
 * same browser sending again updates it rather than adding a second one.
 */
export class RegisterSubscriptionDto {
  @IsUrl({ require_protocol: true, protocols: ['https'] }) endpoint!: string;
  @IsOptional() @ValidateNested() @Type(() => PushKeysDto) keys?: PushKeysDto;
  @IsOptional() @IsIn(['web', 'android', 'ios']) platform?: 'web' | 'android' | 'ios';
}

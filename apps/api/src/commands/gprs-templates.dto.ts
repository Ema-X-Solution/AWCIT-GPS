import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength,
} from 'class-validator';
import { MAX_OFFSET } from '../common/validators';

/** Who a template is for: the whole fleet, or the devices it names. */
export const TEMPLATE_SCOPES = ['all', 'devices'] as const;
export type TemplateScope = (typeof TEMPLATE_SCOPES)[number];

/** The columns the templates table can be ordered by, as the screen draws them. */
export const TEMPLATE_SORT_KEYS = ['title', 'scope', 'createdAt'] as const;
export type TemplateSortKey = (typeof TEMPLATE_SORT_KEYS)[number];

export const MESSAGE_REQUIRED = 'نص الرسالة مطلوب';
export const DEVICES_REQUIRED = 'اختر جهازًا واحدًا على الأقل للقوالب المخصّصة';

/**
 * One template as the form sends it.
 *
 * The title is optional, as the reference's form has it: an operator who only wants the text can leave it
 * empty, and the list falls back to the message itself. The message is not optional - a template without
 * one has nothing to send, and storing it would only make the send dialog offer an empty command.
 */
export class SaveGprsTemplateDto {
  @IsOptional() @IsString() @MaxLength(120) title?: string | null;

  @IsIn(TEMPLATE_SCOPES as unknown as string[]) scope!: TemplateScope;

  @IsString({ message: MESSAGE_REQUIRED })
  @MinLength(1, { message: MESSAGE_REQUIRED })
  @MaxLength(500)
  message!: string;

  /** The devices, when the scope is `devices`. Ignored for `all`, where the whole fleet is the answer. */
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(500) @IsUUID('all', { each: true }) deviceIds?: string[];
}

/** GET /commands/templates: the search box, the sort the header chose, and a page. */
export class TemplatesQuery {
  @IsOptional() @IsString() @MaxLength(120) q?: string;
  @IsOptional() @IsIn(TEMPLATE_SORT_KEYS as unknown as string[]) sort?: TemplateSortKey;
  @IsOptional() @IsIn(['asc', 'desc']) dir?: 'asc' | 'desc';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(MAX_OFFSET) offset?: number;
}

import { BadRequestException } from '@nestjs/common';
import { isUUID, ValidateIf } from 'class-validator';

/** The furthest a list can be paged, and the longest age a filter asks for: ten years, in seconds. */
export const MAX_OFFSET = 10_000_000;
export const MAX_AGE_SECONDS = 315_360_000;
export const MAX_AGE_MINUTES = MAX_AGE_SECONDS / 60;

/**
 * A field that may be left out but not sent as null. `IsOptional` lets null through as well, and on a
 * column that cannot hold one it became a 500.
 */
export const IsOmittable = () => ValidateIf((_object, value) => value !== undefined);

/** The ids of a comma-separated query value. One that is not an id is the caller's mistake. */
export function uuidList(value: string | undefined, name: string): string[] {
  const ids = (value ?? '').split(',').map((id) => id.trim()).filter(Boolean);
  if (!ids.every((id) => isUUID(id))) throw new BadRequestException(`${name} must be a list of ids`);
  return ids;
}

/** Text for a case-insensitive `equals`, which is matched as a pattern: `%`, `_` and `\` are escaped. */
export const literalPattern = (text: string): string => text.replace(/[\\%_]/g, '\\$&');

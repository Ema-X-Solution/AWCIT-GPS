import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';

/** NUL, or half of a surrogate pair: text PostgreSQL refuses, which reached the caller as a 500. */
function unstorable(value: unknown): boolean {
  if (typeof value === 'string') return /[\0\p{Surrogate}]/u.test(value);
  if (typeof value !== 'object' || value === null) return false;
  return Object.entries(value).some(([key, item]) => unstorable(key) || unstorable(item));
}

/** Runs on every parameter, query and body, before any of them reaches a query. */
@Injectable()
export class StorableTextPipe implements PipeTransform {
  transform(value: unknown): unknown {
    if (unstorable(value)) throw new BadRequestException('the request contains characters that cannot be stored');
    return value;
  }
}

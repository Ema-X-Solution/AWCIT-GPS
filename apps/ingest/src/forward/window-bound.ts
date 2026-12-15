/**
 * A window bound must say which zone it is in.
 *
 * "2026-12-15T10:00:00" is 08:00 UTC on a machine in Cairo and 10:00 UTC on a machine in UTC, and
 * nothing in the output would show the difference. Every bound has to carry Z or an offset, so the
 * operator, the command and Traccar all mean the same instant.
 */
export function parseWindowBound(value: string, name: string): Date {
  if (!/([zZ]|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new Error(`${name} must carry an explicit zone (Z or +hh:mm): "${value}" would be read as local time`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${name} is not a valid instant: ${value}`);
  return date;
}

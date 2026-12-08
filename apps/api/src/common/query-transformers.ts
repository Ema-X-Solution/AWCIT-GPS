/** "a,b" and "?x=a&x=b" (and "?x[]=a") all become one trimmed list; empty means undefined. */
export function toStringList({ value }: { value: unknown }): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const raw = Array.isArray(value) ? value : String(value).split(',');
  const list = raw.map((v) => String(v).trim()).filter(Boolean);
  return list.length ? list : undefined;
}

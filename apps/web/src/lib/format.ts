import type { Strings } from '@/lib/i18n';

/** "5 minutes ago" style relative time, worded by the current language's strings. */
export function timeAgo(iso: string | null, t: Strings, now: number = Date.now()): string {
  if (!iso) return t.common.never;
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return t.time.now;
  const m = Math.round(s / 60);
  if (m < 60) return t.time.minutes(m);
  const h = Math.round(m / 60);
  if (h < 24) return t.time.hours(h);
  return t.time.days(Math.round(h / 24));
}

export const formatTime = (iso: string, dateLocale: string): string =>
  new Date(iso).toLocaleString(dateLocale, { dateStyle: 'short', timeStyle: 'short' });

/**
 * The absolute time the table shows, always left to right and in latin digits: 2026/12/08 04:47.
 * A localized short date reverses under the Arabic direction and reads as nonsense in a column.
 */
export const formatTableTime = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

/** The date alone, for a column where a time of day means nothing: 08-12-2026. */
export const formatTableDate = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
};

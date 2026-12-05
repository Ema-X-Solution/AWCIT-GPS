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

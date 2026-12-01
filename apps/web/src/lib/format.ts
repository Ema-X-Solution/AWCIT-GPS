/** "منذ 5 دقائق" style relative time in Arabic. */
export function timeAgo(iso: string | null, now: number = Date.now()): string {
  if (!iso) return 'لم يتصل بعد';
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'الآن';
  const m = Math.round(s / 60);
  if (m < 60) return `منذ ${m} دقيقة`;
  const h = Math.round(m / 60);
  if (h < 24) return `منذ ${h} ساعة`;
  return `منذ ${Math.round(h / 24)} يوم`;
}

export const formatTime = (iso: string): string =>
  new Date(iso).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' });

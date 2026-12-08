/**
 * The eight sensors every vehicle starts with, in the platform's own pairs:
 * the name shown in the tab, then the template it is measured by.
 * The 0006 migration seeds the same list for the vehicles that already exist.
 */
export const DEFAULT_SENSORS: { name: string; template: string }[] = [
  { name: 'تحول قاسي', template: 'Harsh Cornering' },
  { name: 'فرامل قاسية', template: 'Harsh Braking' },
  { name: 'سرعة قاسية', template: 'Harsh acceleration' },
  { name: 'عداد المسافات', template: 'COUNT' },
  { name: 'الأقمار الصناعية', template: 'الاقمار' },
  { name: 'حمل', template: 'الوزن' },
  { name: 'ساعات المحرك', template: 'عمل المحرك' },
  { name: 'الاشتعال داخل المحرك ايقاف/تشغيل', template: 'حاله الموتور' },
];

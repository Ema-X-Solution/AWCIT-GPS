import type { TableSortKey } from '@/lib/types';

/** How a column draws its value. */
export type CellKind = 'text' | 'bool' | 'date' | 'dateOnly' | 'status' | 'speed' | 'percent';

export interface TableColumn {
  /** Also the api's own column key: the export and the saved preferences use the same names. */
  key: string;
  /** The platform's own wording, both languages, kept with the column so the 40 stay in one place. */
  ar: string;
  en: string;
  kind: CellKind;
  align: 'start' | 'end';
  /** Only the columns the api can sort by carry one. */
  sort?: TableSortKey;
  /** False when GET /vehicles/table fills nothing for it: offered in the dialog, never switched on. */
  hasData: boolean;
  /** The name the api's export takes, when it differs from the platform's column key. */
  api?: string;
}

const col = (key: string, ar: string, en: string, kind: CellKind, hasData: boolean, extra: { align?: 'start' | 'end'; sort?: TableSortKey; api?: string } = {}): TableColumn =>
  ({ key, ar, en, kind, hasData, align: extra.align ?? 'start', ...(extra.sort ? { sort: extra.sort } : {}), ...(extra.api ? { api: extra.api } : {}) });

/**
 * The platform's forty table columns, in its own order and wording. Five of them carry data from
 * GET /vehicles/table; the rest are listed so the dialog matches the platform, disabled rather
 * than shown blank.
 */
export const TABLE_COLUMNS: TableColumn[] = [
  col('nationalId', 'هوية شخصية', 'National ID', 'text', false),
  col('name', 'الاسم', 'Name', 'text', true, { sort: 'name' }),
  col('imei', 'IMEI', 'IMEI', 'text', true, { sort: 'imei' }),
  col('online', 'متصل', 'Online', 'bool', true),
  col('position', 'موضع', 'Position', 'text', false),
  col('speed', 'السرعة', 'Speed', 'speed', true, { align: 'end', sort: 'speedKmh', api: 'speed' }),
  col('deviceType', 'نوع الجهاز', 'Device type', 'text', false),
  col('plate', 'رقم لوحة', 'Plate', 'text', true, { sort: 'plate' }),
  col('vin', 'الرقم التعريفي للسيارة VIN', 'VIN', 'text', false),
  col('registrationNo', 'التسجيل / رقم الاصول', 'Registration / asset no.', 'text', false),
  col('owner', 'مالك السيارة / مدير', 'Vehicle owner / manager', 'text', false),
  col('notes', 'ملاحظات إضافية', 'Additional notes', 'text', false),
  col('phone', 'رقم الهاتف', 'Phone number', 'text', false),
  col('simActivated', 'تاريخ تفعيل بطاقة SIM', 'SIM activation date', 'dateOnly', false),
  col('simExpires', 'تاريخ انتهاء صلاحية بطاقة SIM', 'SIM expiry date', 'dateOnly', false),
  col('installDate', 'تاريخ التثبيت', 'Installation date', 'dateOnly', false),
  col('distance', 'مسافة', 'Distance', 'text', false),
  col('idleDuration', 'مدة الخمول', 'Idle duration', 'text', false),
  col('ignitionDuration', 'مدة الاشتعال', 'Ignition duration', 'text', false),
  col('battery', 'النسبة المئوية', 'Percentage', 'percent', true, { align: 'end' }),
  col('quantity', 'كمية', 'Quantity', 'text', false),
  col('price', 'السعر', 'Price', 'text', false),
  col('stopDuration', 'مدة التوقف', 'Stop duration', 'text', false),
  col('group', 'مجموعة', 'Group', 'text', true, { sort: 'group' }),
  col('lastEventAddress', 'عنوان الحدث الأخير', 'Last event address', 'text', true, { api: 'address' }),
  col('lastEventTime', 'وقت الحدث الأخير', 'Last event time', 'date', true, { api: 'lastSeen' }),
  col('lastEventType', 'نوع آخر حدث', 'Last event type', 'text', false),
  col('tabuk', 'تبوك', 'Tabuk', 'text', false),
  col('expiresAt', 'تاريخ انتهاء الصلاحية', 'Expiry date', 'dateOnly', true, { sort: 'simExpires', api: 'simExpires' }),
  col('lastSeen', 'اخر اتصال', 'Last contact', 'date', true, { sort: 'lastSeen', api: 'deviceLastSeen' }),
  col('createdAt', 'أنشئت في', 'Created at', 'date', false),
  col('ignition', 'حاله الموتور(الاشتعال داخل المحرك ايقاف / تشغيل)', 'Ignition state', 'bool', true),
  col('engineHours', 'عمل المحرك(ساعات المحرك)', 'Engine hours', 'text', false),
  col('harshAcceleration', 'Harsh acceleration(سرعة قاسية)', 'Harsh acceleration', 'text', false),
  col('harshBraking', 'Harsh Braking(فرامل قاسية)', 'Harsh braking', 'text', false),
  col('harshCornering', 'Harsh Cornering(تحول قاسي)', 'Harsh cornering', 'text', false),
  col('weight', 'weight(حمل)', 'Weight (load)', 'text', false),
  col('weightKg', 'الوزن(حمل)', 'Weight kg (load)', 'text', false),
  col('odometer', 'COUNT(عداد المسافات)', 'Odometer count', 'text', false),
  col('satellites', 'الاقمار(الأقمار الصناعية)', 'Satellites', 'text', false),
];

export const COLUMN_KEYS = TABLE_COLUMNS.map((c) => c.key);
/** The five the platform shows on a fresh table, in its own order. */
export const DEFAULT_COLUMN_KEYS = ['name', 'imei', 'online', 'expiresAt', 'lastSeen'];

/** The keys the api's export understands, in the same order as the visible columns. */
export const exportKeys = (keys: string[]): string[] =>
  visibleColumns(keys).map((c) => c.api ?? c.key);

/** A column's wording in the current language; the two right-to-left-only languages read Arabic. */
export const columnLabel = (column: TableColumn, lang: string): string =>
  lang === 'ar' || lang === 'ur' ? column.ar : column.en;

/** Saved preferences from before the forty-column catalogue, keyed by their old names. */
const LEGACY: Record<string, string> = {
  simExpires: 'expiresAt', address: 'lastEventAddress', lastSeenAt: 'lastSeen',
  deviceLastSeen: 'lastSeen', deviceEnabled: 'ignition',
};

/** The chosen keys as columns, in the saved order; anything unknown or without data is dropped. */
export function visibleColumns(keys: string[]): TableColumn[] {
  const saved = keys.length ? keys : DEFAULT_COLUMN_KEYS;
  const migrated = saved.map((k) => LEGACY[k] ?? k);
  // A list saved before the forty-column catalogue comes back in the platform's own order.
  const wanted = saved.some((k) => LEGACY[k])
    ? [...migrated].sort((a, b) => COLUMN_KEYS.indexOf(a) - COLUMN_KEYS.indexOf(b))
    : migrated;
  return wanted
    .map((key) => TABLE_COLUMNS.find((c) => c.key === key))
    .filter((c): c is TableColumn => Boolean(c) && c!.hasData);
}

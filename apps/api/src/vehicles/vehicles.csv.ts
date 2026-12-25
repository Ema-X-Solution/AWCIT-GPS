/** One exportable column: its key (what the API and the URL use) and the header a person reads. */
export interface ExportColumn {
  key: string;
  labelAr: string;
  labelEn: string;
  /** Reads the value out of a table row. */
  value: (row: Record<string, unknown>) => unknown;
}

const text = (key: string) => (row: Record<string, unknown>) => row[key] ?? null;
const iso = (key: string) => (row: Record<string, unknown>) => {
  const value = row[key];
  return value instanceof Date ? value.toISOString() : (value ?? null);
};

/** The column catalogue of the vehicles table, in the order the platform lists it. */
export const EXPORT_COLUMNS: ExportColumn[] = [
  { key: 'name', labelAr: 'الاسم', labelEn: 'Name', value: text('name') },
  { key: 'status', labelAr: 'الحالة', labelEn: 'Status', value: text('status') },
  { key: 'plate', labelAr: 'اللوحة', labelEn: 'Plate', value: text('plate') },
  { key: 'imei', labelAr: 'IMEI', labelEn: 'IMEI', value: text('imei') },
  { key: 'group', labelAr: 'المجموعة', labelEn: 'Group', value: text('groupName') },
  { key: 'online', labelAr: 'متصل', labelEn: 'Online', value: text('online') },
  { key: 'lastSeen', labelAr: 'آخر اتصال', labelEn: 'Last contact', value: iso('lastPositionAt') },
  { key: 'speed', labelAr: 'السرعة', labelEn: 'Speed', value: text('speedKmh') },
  { key: 'ignition', labelAr: 'المحرك', labelEn: 'Ignition', value: text('ignition') },
  { key: 'engineStatus', labelAr: 'حالة المحرك', labelEn: 'Engine', value: text('engineStatus') },
  { key: 'battery', labelAr: 'البطارية', labelEn: 'Battery', value: text('batteryPct') },
  { key: 'address', labelAr: 'العنوان', labelEn: 'Address', value: text('address') },
  { key: 'deviceEnabled', labelAr: 'الجهاز مفعل', labelEn: 'Device on', value: text('deviceEnabled') },
  { key: 'active', labelAr: 'نشط', labelEn: 'Active', value: text('active') },
  { key: 'simExpires', labelAr: 'انتهاء الشريحة', labelEn: 'SIM expires', value: iso('simExpiresAt') },
  { key: 'isExpired', labelAr: 'الشريحة منتهية', labelEn: 'SIM expired', value: text('isExpired') },
  { key: 'simActivated', labelAr: 'تفعيل الشريحة', labelEn: 'SIM activated', value: iso('simActivatedAt') },
  { key: 'ownerName', labelAr: 'المالك', labelEn: 'Owner', value: text('ownerName') },
  { key: 'registrationNo', labelAr: 'رقم التسجيل', labelEn: 'Registration no', value: text('registrationNo') },
  { key: 'vin', labelAr: 'VIN', labelEn: 'VIN', value: text('vin') },
  { key: 'phone', labelAr: 'الهاتف', labelEn: 'Phone', value: text('phone') },
  { key: 'notes', labelAr: 'ملاحظات', labelEn: 'Notes', value: text('notes') },
  { key: 'comment', labelAr: 'تعليق', labelEn: 'Comment', value: text('comment') },
  { key: 'speedLimit', labelAr: 'حد السرعة', labelEn: 'Speed limit', value: text('speedLimitKmh') },
  { key: 'model', labelAr: 'موديل الجهاز', labelEn: 'Device model', value: text('model') },
  { key: 'protocol', labelAr: 'البروتوكول', labelEn: 'Protocol', value: text('protocol') },
  { key: 'deviceLastSeen', labelAr: 'آخر باكت', labelEn: 'Last packet', value: iso('lastSeenAt') },
  { key: 'createdAt', labelAr: 'تاريخ الإضافة', labelEn: 'Added', value: iso('createdAt') },
  { key: 'type', labelAr: 'النوع', labelEn: 'Type', value: text('type') },
];

export const COLUMN_KEYS = EXPORT_COLUMNS.map((c) => c.key);

/** What the export carries when the caller names no columns. */
export const DEFAULT_COLUMNS = ['name', 'imei', 'online', 'lastSeen', 'simExpires'];

/** Keeps unknown keys out and falls back to the default set when nothing usable is left. */
export function resolveColumns(keys?: string[]): ExportColumn[] {
  const wanted = (keys ?? []).map((key) => EXPORT_COLUMNS.find((c) => c.key === key)).filter(Boolean) as ExportColumn[];
  if (wanted.length) return wanted;
  return DEFAULT_COLUMNS.map((key) => EXPORT_COLUMNS.find((c) => c.key === key) as ExportColumn);
}

/**
 * A value starting with = + - @, a tab or a carriage return is a formula to Excel, so it is prefixed with a quote.
 * Everything is quoted, which also protects commas, quotes and newlines.
 */
function cell(value: unknown, lang: 'ar' | 'en'): string {
  if (value === null || value === undefined) return '""';
  let out = typeof value === 'boolean' ? (value ? (lang === 'ar' ? 'نعم' : 'yes') : (lang === 'ar' ? 'لا' : 'no')) : String(value);
  if (/^[=+\-@\t\r]/.test(out)) out = `'${out}`;
  return `"${out.replace(/"/g, '""')}"`;
}

/** The CSV body: BOM first so Excel reads the Arabic, CRLF rows, a header from the column labels. */
export function toCsv(rows: Record<string, unknown>[], columns: ExportColumn[], lang: 'ar' | 'en'): string {
  const header = columns.map((c) => cell(lang === 'ar' ? c.labelAr : c.labelEn, lang)).join(',');
  const lines = rows.map((row) => columns.map((c) => cell(c.value(row), lang)).join(','));
  return `\uFEFF${[header, ...lines].join('\r\n')}\r\n`;
}

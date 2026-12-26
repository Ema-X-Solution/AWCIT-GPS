import { APP_TIME_ZONE } from './app-time';
/**
 * The report catalog, in the reference platform's own order.
 *
 * The list is the one read out of the real Injaz account on 2026-12-21 (73 types, ids not in
 * sequence) and the fields are the ones each type actually asks for there. `implemented` marks the
 * types this build generates; the rest are listed so the picker looks and reads like the reference
 * and so a later phase can fill them in without renumbering anything.
 *
 * Pure data: no imports, safe in the browser and on the server.
 */

/** A field a report type asks for. Names follow the reference's own form, not its labels. */
export type ReportField =
  | 'period'
  | 'devices'
  | 'geofences'
  | 'metas'
  | 'speed_limit'
  | 'stops'
  | 'addresses'
  | 'zones_instead'
  | 'sensors';

export interface ReportType {
  /** The reference's id, kept so the order and the numbers match its own picker. */
  id: number;
  /** Stable name our code and saved rows use. */
  slug: string;
  ar: string;
  en: string;
  fields: ReportField[];
  /** True when this build can generate it from our own data. */
  implemented: boolean;
}

/** Every field a period-based report asks for, in the order the reference draws them. */
const ALL: ReportField[] = ['period', 'devices', 'metas', 'stops', 'addresses', 'zones_instead'];
const WITH_ZONES: ReportField[] = ['period', 'devices', 'geofences', 'metas', 'speed_limit', 'stops', 'addresses', 'zones_instead'];
const WITH_SPEED: ReportField[] = ['period', 'devices', 'metas', 'speed_limit', 'addresses', 'zones_instead'];
const PLAIN: ReportField[] = ['period', 'devices', 'metas', 'speed_limit', 'stops'];

/** The six this phase generates, by the reference's id. */
const IMPLEMENTED = new Set([1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 25, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 47, 48, 49, 53, 54, 55, 56, 57, 61, 62, 63, 64, 65, 66, 67, 68, 71, 72, 77, 78, 79, 80, 81, 86, 87, 93, 94, 95, 98, 99, 100, 102]);

interface Row {
  id: number;
  slug: string;
  ar: string;
  en: string;
  fields: ReportField[];
}

const ROWS: Row[] = [
  { id: 1, slug: 'general_info', ar: 'معلومات عامة', en: 'General information', fields: PLAIN },
  { id: 81, slug: 'general_info_shift', ar: 'معلومات عامة (وقت التناوب)', en: 'General information (shift time)', fields: PLAIN },
  { id: 2, slug: 'general_info_merged', ar: 'معلومات عامة مندمجة', en: 'General information, merged', fields: PLAIN },
  { id: 16, slug: 'general_info_merged_custom', ar: 'معلومات عامة و مدمجة و مخصصة', en: 'General information, merged and custom', fields: PLAIN },
  { id: 42, slug: 'general_info_custom_2', ar: 'معلومات عامة (مدمجة) مخصصة 2', en: 'General information (merged) custom 2', fields: PLAIN },
  { id: 49, slug: 'general_info_custom_3', ar: 'معلومات عامة (مدمجة) مخصصة 3', en: 'General information (merged) custom 3', fields: WITH_ZONES },
  { id: 56, slug: 'general_info_custom_4', ar: 'معلومات عامة (مدمجة) مخصصة 4', en: 'General information (merged) custom 4', fields: PLAIN },
  { id: 66, slug: 'general_info_custom_5', ar: 'معلومات عامة (مدمجة) مخصصة 5', en: 'General information (merged) custom 5', fields: WITH_ZONES },
  { id: 3, slug: 'drives_stops', ar: 'الحركة و التوقف', en: 'Movement and stops', fields: ALL },
  { id: 87, slug: 'drives_stops_merged', ar: 'الحركة و التوقف / تم الدمج', en: 'Movement and stops, merged', fields: ALL },
  { id: 18, slug: 'drives_stops_geofence', ar: 'الحركة و التوقف / حدود جغرافية', en: 'Movement and stops, geofences', fields: WITH_ZONES },
  { id: 19, slug: 'drives_stops_drivers', ar: 'الحركة و التوقف / السائقين', en: 'Movement and stops, drivers', fields: WITH_ZONES },
  { id: 21, slug: 'drives_stops_drivers_business', ar: 'الحركة و التوقف / السائقين (اعمال)', en: 'Movement and stops, drivers (business)', fields: WITH_ZONES },
  { id: 22, slug: 'drives_stops_drivers_private', ar: 'الحركة و التوقف / السائقين (Private)', en: 'Movement and stops, drivers (private)', fields: WITH_ZONES },
  { id: 41, slug: 'drives_stops_simple', ar: 'محركات الأقراص وتوقف تقرير مبسط', en: 'Drives and stops, simplified', fields: ALL },
  { id: 72, slug: 'driving_time', ar: 'وقت القيادة', en: 'Driving time', fields: PLAIN },
  { id: 40, slug: 'stops', ar: 'التوقفات', en: 'Stops', fields: ALL },
  { id: 95, slug: 'stops_filtered', ar: 'التوقفات (منقي)', en: 'Stops (filtered)', fields: ALL },
  { id: 4, slug: 'trip_statement', ar: 'بيان الحركة للرحلة', en: 'Trip statement', fields: ALL },
  { id: 39, slug: 'travel_sheet', ar: 'ورقة سفر مخصصة', en: 'Custom travel sheet', fields: ALL },
  { id: 61, slug: 'trip_statement_business', ar: 'بيان الحركة للرحلة (اعمال/خاص)', en: 'Trip statement (business/private)', fields: WITH_ZONES },
  { id: 5, slug: 'overspeed', ar: 'السرعة الزائدة', en: 'Overspeed', fields: WITH_SPEED },
  { id: 47, slug: 'overspeed_geofence', ar: 'السرعة الزائدة / حدود جغرافية', en: 'Overspeed, geofences', fields: WITH_ZONES },
  { id: 33, slug: 'overspeed_selected', ar: 'السرعة الزائدة - سجلات مركبة محددة', en: 'Overspeed, selected vehicles', fields: WITH_SPEED },
  { id: 34, slug: 'overspeed_summary', ar: 'أكثر من مسرعة - ملخص', en: 'Overspeed summary', fields: ['period', 'devices', 'metas', 'speed_limit'] },
  { id: 45, slug: 'speed_report', ar: 'تقرير السرعة', en: 'Speed report', fields: WITH_ZONES },
  { id: 6, slug: 'underspeed', ar: 'أقل من السرعة المسموح بها', en: 'Under the allowed speed', fields: WITH_SPEED },
  { id: 53, slug: 'geofences', ar: 'حدود جغرافية', en: 'Geofences', fields: ['period', 'devices', 'geofences', 'metas'] },
  { id: 7, slug: 'geofence_in_out', ar: 'داخل و خارج المناطق الجغرافية', en: 'Inside and outside geofences', fields: ['period', 'devices', 'geofences', 'metas', 'addresses', 'zones_instead'] },
  { id: 94, slug: 'geofence_out', ar: 'سياج جغرافي خارج', en: 'Outside geofences', fields: ['period', 'devices', 'geofences', 'metas', 'addresses'] },
  { id: 98, slug: 'geofence_in_out_drivers', ar: 'داخل و خارج المناطق الجغرافية السائقين', en: 'Inside and outside geofences, drivers', fields: ['period', 'devices', 'geofences', 'metas', 'addresses', 'zones_instead'] },
  { id: 71, slug: 'geofence_in_out_merged', ar: 'دمج السياج الجغرافي في / خارج', en: 'Geofence in/out, merged', fields: ['period', 'devices', 'geofences', 'metas', 'addresses', 'zones_instead'] },
  { id: 15, slug: 'geofence_24h', ar: 'وضع الحدود الجغرافية للدخول و الخروج مدة 24 ساعة', en: 'Geofence in/out, 24 hours', fields: ['period', 'devices', 'geofences', 'metas', 'addresses', 'zones_instead'] },
  { id: 20, slug: 'geofence_ignition', ar: 'داخل و خارج المناطق الجغرافية (الاشتعال داخل المحرك ايقاف / تشغيل)', en: 'Geofence in/out (ignition)', fields: WITH_ZONES },
  { id: 28, slug: 'geofence_shift', ar: 'داخل و خارج المناطق الجغرافية (Shift)', en: 'Geofence in/out (shift)', fields: ['period', 'devices', 'geofences', 'metas'] },
  { id: 31, slug: 'geofence_touch_all', ar: 'Geofence (لمس كل)', en: 'Geofence (touch all)', fields: WITH_ZONES },
  { id: 44, slug: 'geofence_touch_all_2', ar: 'Geofence (المس الكل) 2', en: 'Geofence (touch all) 2', fields: ['period', 'devices', 'geofences', 'metas'] },
  { id: 57, slug: 'geofence_grouped', ar: 'Geofence في (مجمعة)', en: 'Geofence (grouped)', fields: ['period', 'devices', 'geofences', 'metas'] },
  { id: 80, slug: 'devices_in_geofence', ar: 'الأجهزة في السياج الجغرافي', en: 'Devices in a geofence', fields: ['period', 'devices', 'geofences', 'metas'] },
  { id: 8, slug: 'events', ar: 'الأحداث', en: 'Events', fields: ['period', 'devices', 'metas', 'addresses', 'zones_instead'] },
  { id: 10, slug: 'fuel_level', ar: 'مستوى الوقود', en: 'Fuel level', fields: ['period', 'devices', 'metas', 'addresses', 'zones_instead'] },
  { id: 11, slug: 'fuel_refill', ar: 'اعادة تعبئة الوقود', en: 'Fuel refills', fields: ['period', 'devices', 'metas', 'addresses', 'zones_instead'] },
  { id: 12, slug: 'fuel_theft', ar: 'سرقات الوقود', en: 'Fuel theft', fields: ['period', 'devices', 'metas', 'addresses', 'zones_instead'] },
  { id: 13, slug: 'temperature', ar: 'درجة الحرارة', en: 'Temperature', fields: ['period', 'devices', 'metas', 'addresses', 'zones_instead'] },
  { id: 77, slug: 'temperature_summary', ar: 'درجة الحرارة مع ملخص', en: 'Temperature with summary', fields: ['period', 'devices', 'metas', 'addresses', 'zones_instead'] },
  { id: 14, slug: 'rag', ar: 'RAG', en: 'RAG', fields: ['period', 'devices', 'metas', 'speed_limit'] },
  { id: 63, slug: 'rag_2', ar: 'RAG 2', en: 'RAG 2', fields: ['period', 'devices', 'metas', 'speed_limit'] },
  { id: 86, slug: 'rag_driver', ar: 'RAG / سائق', en: 'RAG, driver', fields: ['period', 'devices', 'metas', 'speed_limit'] },
  { id: 23, slug: 'rag_seatbelt', ar: 'RAG / حزام المقعد', en: 'RAG, seat belt', fields: ['period', 'devices', 'metas', 'speed_limit'] },
  { id: 70, slug: 'rag_geofence', ar: 'RAG | الأسوار الجغرافية', en: 'RAG, geofences', fields: ['period', 'devices', 'geofences', 'metas', 'speed_limit', 'addresses'] },
  { id: 25, slug: 'vehicle_log', ar: 'سجل السيارة', en: 'Vehicle log', fields: WITH_ZONES },
  { id: 99, slug: 'object_log_simple', ar: 'سجل الكائنات / مبسط', en: 'Object log, simplified', fields: WITH_ZONES },
  { id: 62, slug: 'odometer', ar: 'عداد المسافات', en: 'Odometer', fields: ['period', 'devices', 'metas'] },
  { id: 78, slug: 'odometer_daily', ar: 'عداد المسافات يوميا', en: 'Odometer, daily', fields: ['period', 'devices', 'metas'] },
  { id: 29, slug: 'engine_hours_daily', ar: 'ساعات المحرك يوميا', en: 'Engine hours, daily', fields: ['period', 'devices', 'metas'] },
  { id: 64, slug: 'engine_hours_chart', ar: 'ساعات المحرك يوميا رسم بياني', en: 'Engine hours, daily chart', fields: ['period', 'devices', 'metas', 'stops', 'addresses', 'zones_instead'] },
  { id: 48, slug: 'work_hours_daily', ar: 'ساعات العمل يوميا', en: 'Work hours, daily', fields: PLAIN },
  { id: 30, slug: 'ignition_on_off', ar: 'الاشتعال داخل المحرك ايقاف / تشغيل', en: 'Ignition on/off', fields: ['period', 'devices', 'metas', 'addresses'] },
  { id: 32, slug: 'commands_sent', ar: 'أوامر مرسلة', en: 'Commands sent', fields: ['period', 'devices', 'metas'] },
  { id: 35, slug: 'device_install', ar: 'تركيب الكائنات', en: 'Device installation', fields: ['period', 'metas'] },
  { id: 36, slug: 'device_install_offline', ar: 'تثبيت الكائنات دون اتصال', en: 'Device installation, offline', fields: ['period', 'metas'] },
  { id: 38, slug: 'devices_offline', ar: 'كائنات دون اتصال', en: 'Devices offline', fields: ['period', 'devices', 'metas', 'addresses', 'zones_instead'] },
  { id: 93, slug: 'last_location', ar: 'الموقع الأخير', en: 'Last location', fields: ['metas', 'devices', 'geofences', 'addresses'] },
  { id: 37, slug: 'load_unload', ar: 'تحميل / تفريغ', en: 'Load / unload', fields: ['period', 'devices', 'metas', 'addresses', 'zones_instead'] },
  { id: 67, slug: 'geofence_stops', ar: 'عدد توقف السياج الجغرافي', en: 'Geofence stop count', fields: ['period', 'devices', 'geofences', 'metas', 'stops'] },
  { id: 68, slug: 'geofence_stops_transitions', ar: 'عدد توقف السياج الجغرافي (التحولات)', en: 'Geofence stop count (transitions)', fields: ['period', 'devices', 'geofences', 'metas', 'stops'] },
  { id: 43, slug: 'roads', ar: 'طرق', en: 'Roads', fields: PLAIN },
  { id: 65, slug: 'roads_summary', ar: 'طرق مع ملخص', en: 'Roads with summary', fields: PLAIN },
  { id: 54, slug: 'poi_stop_duration', ar: 'POI - مدة التوقف', en: 'POI, stop duration', fields: ['period', 'devices', 'metas', 'addresses', 'zones_instead'] },
  { id: 55, slug: 'poi_idle_duration', ar: 'POI - مدة الخمول', en: 'POI, idle duration', fields: ['period', 'devices', 'metas', 'addresses', 'zones_instead'] },
  { id: 79, slug: 'driver_daily_distance', ar: 'المسافة اليومية للسائق', en: 'Driver daily distance', fields: ['period', 'devices', 'metas'] },
  { id: 100, slug: 'hotspots', ar: 'النقاط الساخنة', en: 'Hotspots', fields: ['period', 'devices', 'metas', 'stops', 'addresses'] },
  { id: 102, slug: 'logical_sensors', ar: 'أجهزة الاستشعار المنطقية', en: 'Logical sensors', fields: ['period', 'devices', 'metas', 'addresses', 'zones_instead', 'sensors'] },
];

export const REPORT_TYPES: ReportType[] = ROWS.map((r) => ({ ...r, implemented: IMPLEMENTED.has(r.id) }));

export const REPORT_TYPE_BY_ID = new Map<number, ReportType>(REPORT_TYPES.map((t) => [t.id, t]));
export const REPORT_TYPE_BY_SLUG = new Map<string, ReportType>(REPORT_TYPES.map((t) => [t.slug, t]));

export const reportTypeById = (id: number): ReportType | undefined => REPORT_TYPE_BY_ID.get(id);
export const reportTypeBySlug = (slug: string): ReportType | undefined => REPORT_TYPE_BY_SLUG.get(slug);
export const reportHasField = (type: ReportType | undefined, field: ReportField): boolean =>
  !!type && type.fields.includes(field);

/** A type's name in the reader's language; the reference only has Arabic, so English is ours. */
export function reportTypeName(type: ReportType, lang: string): string {
  return lang === 'ar' ? type.ar : type.en;
}

/** The export shapes the form offers, in the reference's order. */
export type ReportFormat = 'html' | 'json' | 'xls' | 'xlsx' | 'pdf' | 'pdf-landscape';

export interface ReportFormatInfo {
  key: ReportFormat;
  ext: string;
  /** What the picker says, in both languages. */
  ar: string;
  en: string;
  mime: string;
  /** The two PDF shapes share one renderer and differ only in the page's orientation. */
  landscape?: boolean;
}

export const REPORT_FORMATS: ReportFormatInfo[] = [
  { key: 'html', ext: 'html', ar: 'HTML', en: 'HTML', mime: 'text/html; charset=utf-8' },
  { key: 'json', ext: 'json', ar: 'جسون', en: 'JSON', mime: 'application/json; charset=utf-8' },
  { key: 'xls', ext: 'xls', ar: 'XLS', en: 'XLS', mime: 'application/vnd.ms-excel' },
  { key: 'xlsx', ext: 'xlsx', ar: 'XLSX', en: 'XLSX', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  { key: 'pdf', ext: 'pdf', ar: 'PDF', en: 'PDF', mime: 'application/pdf' },
  { key: 'pdf-landscape', ext: 'pdf', ar: 'PDF Landscape', en: 'PDF Landscape', mime: 'application/pdf', landscape: true },
];

export const REPORT_FORMAT_BY_KEY = new Map<string, ReportFormatInfo>(REPORT_FORMATS.map((f) => [f.key, f]));
export const reportFormat = (key: string): ReportFormatInfo | undefined => REPORT_FORMAT_BY_KEY.get(key);

/** What a saved report can be scheduled to do. Nothing sends yet; the row records the choice. */
export type ReportSchedule = 'none' | 'daily' | 'weekly' | 'monthly';

/** The file name the reference builds: `<slug>_<from>_<to>_<epoch ms>.<ext>`. */
export function reportFileName(type: ReportType, format: ReportFormatInfo, from: Date | null, to: Date | null, stamp: number): string {
  // The name carries the period the report prints, read on the platform's clock: a report for
  // 25 December in Riyadh was named `2026_12_24_21_00_00` when this was UTC, which is not the day
  // the operator sees on the page or in the file.
  const f = (d: Date | null) => (d ? platformStamp(d) : 'none');
  return `${type.slug}_report_${f(from)}_${f(to)}_${stamp}.${format.ext}`;
}

/** `YYYY_MM_DD_HH_mm_ss` on the platform's clock, the shape a file name wants. */
function platformStamp(date: Date): string {
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat('en-GB', {
    timeZone: APP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(date)) parts[part.type] = part.value;
  return `${parts.year}_${parts.month}_${parts.day}_${parts.hour === '24' ? '00' : parts.hour}_${parts.minute}_${parts.second}`;
}

import { BadRequestException, GoneException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@awcit/db';
import { REPORT_TYPES, reportFormat, reportTypeById, type ReportType } from '@awcit/core';
import { Actor, vehicleScope } from '../common/vehicle-scope';
import { MAX_REPORT_VEHICLES, REPORT_LOG_GLOBAL_QUOTA_BYTES, REPORT_LOG_QUOTA_BYTES } from './report-limits';
import { PrismaService } from '../common/prisma.service';
import {
  Cell, ReportColumn, ReportDevice, ReportDoc, SummaryItem, alertLabel, distanceCell, duration, km, mapCell,
  mapCellLatFirst, offsetMinutes, speed, stamp, stampDateFirst, stampTimeFirst,
} from './report-doc';
import { IdleInterval, TripRow, idleSecondsIn, movementMergedTable, movementTable, movementVariantTable, segmentsFor, totals } from './report-segments';
import { GeneralKind, generalDays, generalInfoSummary, generalInfoTable, mergeDays } from './report-general';
import { travelSheetTable, tripStatementTable, tripVisits } from './report-trips';
import { overspeedSelectedSummary, overspeedSelectedTable } from './report-selected';
import { underspeedSummary, underspeedTable, underspeedTrips } from './report-underspeed';
import { engineHoursDailyTable } from './report-hours';
import { SensorReading, fuelEventTable, fuelEvents, sensorSeries, sensorSummary } from './report-sensors';
import { RagReading, RagRow, harshCounts, ragLegend, ragTable } from './report-rag';
import { WorkDay, dailyDistanceTable, engineHoursBars, objectLogTable, workHoursTable } from './report-daily';
import { ZoneShape, geofenceDailyTable, geofenceGroupedTable, geofenceIgnitionTable, geofenceInOutTable, geofenceListingTable, geofenceMergedInOutTable, geofenceOutsideTable, geofenceShiftTable, geofenceStopPivot, geofenceTouchAllTable, insideZone, overspeedInZonesTable, staysInside } from './report-geofence';

/** What the form sends to the generator. */
export interface GenerateInput {
  typeId: number;
  from: Date | null;
  to: Date | null;
  vehicleIds: string[];
  speedLimit?: number | null;
  skipEmpty: boolean;
  addresses: boolean;
  zonesInstead: boolean;
  lang: 'ar' | 'en';
  tz: string;
  /** Weekday numbers as JS counts them (0 = Sunday); empty or absent means every day. */
  weekdays?: number[];
  /** The saved report's own name, when the generation came from a saved row. */
  title?: string | null;
  /** The geofences the report is about; empty or absent means every visible one. */
  geofenceIds?: string[];
  /** The shortest stop that counts as a stop, in minutes; absent keeps the report's own default. */
  minStopMinutes?: number | null;
  /** Extra columns the output carries, by key: driver, plate, trailer. */
  metaColumns?: string[];
  /** Set by the service, never by the caller: zones must be tied to one of these vehicles. */
  zoneVehicleIds?: string[] | null;
}

/** An id no account has, so a request without an account matches no saved row. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

/** The longest period one report may cover: a full year of history, with a few days to spare. */
const MAX_RANGE_DAYS = 370;

export function assertReportRange(from: Date, to: Date): void {
  if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * 86_400_000) {
    throw new BadRequestException(`the period is longer than ${MAX_RANGE_DAYS} days`);
  }
}

/** The zones a report reads: the chosen ones, inside the ones the account may see. */
function zonesFor(input: GenerateInput | undefined): Prisma.GeofenceWhereInput {
  return {
    visible: true,
    ...(input?.geofenceIds?.length ? { id: { in: input.geofenceIds } } : {}),
    ...(input?.zoneVehicleIds ? { vehicles: { some: { vehicleId: { in: input.zoneVehicleIds } } } } : {}),
  };
}

interface OdometerRow { vehicleId: string; firstOdo: number | null; lastOdo: number | null }
interface IdleRow { vehicleId: string; start: Date; end: Date }
interface OverspeedRow {
  vehicleId: string; start: Date; end: Date; maxSpeed: number; avgSpeed: number;
  lat: number | null; lon: number | null;
}
interface EventRow { vehicleId: string; type: string; occurredAt: Date; lat: number | null; lon: number | null }
interface IgnitionRow { vehicleId: string; ts: Date; lat: number; lon: number; on: boolean; speedKmh: number }
interface DailyHoursRow {
  vehicleId: string; day: string; points: number; firstHours: number | null; lastHours: number | null;
}
interface DailyOdoRow {
  vehicleId: string; day: string; points: number; firstOdo: number | null; lastOdo: number | null;
}
interface LogRow {
  vehicleId: string; ts: Date; lat: number; lon: number; speedKmh: number;
  heading: number | null; altitude: number | null; satellites: number | null; odometer: number | null;
  ignition: boolean | null;
}
interface SeenRow {
  vehicleId: string; seenAt: Date; speedKmh: number | null; lat: number | null; lon: number | null;
  altitude: number | null; heading: number | null; odometer: number | null;
}

/** The extra columns a report can be asked to carry, by the key the form sends. */
const META_COLUMNS: Record<string, { ar: string; en: string }> = {
  driver: { ar: 'سائق', en: 'Driver' },
  plate: { ar: 'لوحة', en: 'Plate' },
  trailer: { ar: 'مقطورة', en: 'Trailer' },
};

/**
 * Appends the columns the form asked for. Nothing in our storage carries a driver, a plate or a
 * trailer, so each one prints a dash: the column is what was asked for, and a dash says we have no
 * value for it rather than a blank that reads as an oversight.
 */
function withMetaColumns(doc: ReportDoc, keys: string[]): ReportDoc {
  const wanted = keys.filter((k) => META_COLUMNS[k]);
  if (!wanted.length || doc.columns.length === 0) return doc;
  const columns = [...doc.columns, ...wanted.map((k) => ({ key: `meta_${k}`, ar: META_COLUMNS[k].ar, en: META_COLUMNS[k].en }))];
  const rows = doc.rows.map((row) => [...row, ...wanted.map(() => '—' as Cell)]);
  const totals = doc.totals ? [...doc.totals, ...wanted.map(() => '' as Cell)] : doc.totals;
  return { ...doc, columns, rows, totals };
}

/**
 * The types whose source we do not hold yet, each with the one line that says which source it is.
 *
 * A report that cannot be filled says so on its own page: the card, the period and the device, and a
 * sentence naming what is missing. That is better than a table of dashes, which reads like a period
 * with nothing in it rather than a report we cannot write.
 */
const NOT_YET: Record<string, { ar: string; en: string }> = {
  commands_sent: { ar: 'سجل الأوامر المرسلة غير مخزّن بعد', en: 'the log of commands sent is not stored yet' },
  device_install: { ar: 'تواريخ تركيب الأجهزة غير مخزّنة بعد', en: 'device installation dates are not stored yet' },
  device_install_offline: { ar: 'تواريخ تركيب الأجهزة غير مخزّنة بعد', en: 'device installation dates are not stored yet' },
  load_unload: { ar: 'التحميل والتفريغ يحتاج حساساً لا يرسله هذا الجهاز', en: 'load and unload needs a sensor this device does not send' },
  roads: { ar: 'أسماء الطرق تحتاج مطابقة الخريطة، وهي غير مفعّلة بعد', en: 'road names need map matching, which is not enabled yet' },
  roads_summary: { ar: 'أسماء الطرق تحتاج مطابقة الخريطة، وهي غير مفعّلة بعد', en: 'road names need map matching, which is not enabled yet' },
  poi_stop_duration: { ar: 'قائمة نقاط الاهتمام غير مخزّنة بعد', en: 'the points of interest list is not stored yet' },
  poi_idle_duration: { ar: 'قائمة نقاط الاهتمام غير مخزّنة بعد', en: 'the points of interest list is not stored yet' },
  hotspots: { ar: 'النقاط الساخنة تحتاج تجميع التوقفات على الخريطة، وهو غير مبني بعد', en: 'hotspots need stops grouped on the map, which is not built yet' },
  logical_sensors: { ar: 'الأجهزة المنطقية غير معرّفة على هذا الحساب', en: 'no logical sensors are defined on this account' },
};

const notYetReport = (slug: string): Pick<ReportDoc, 'columns' | 'rows' | 'summary' | 'notice'> => ({
  columns: [], rows: [], summary: [],
  notice: NOT_YET[slug] ?? { ar: 'هذا التقرير غير متاح بعد', en: 'this report is not available yet' },
});

const MAX_EVENT_ROWS = 5000;
const MIN_IDLE_SECONDS = 60;
/** The shortest stop the filtered list keeps: anything shorter is a light, not a stop. */
const FILTERED_STOP_SECONDS = 300;

const ids = (list: string[]) => Prisma.sql`ARRAY[${Prisma.join(list.map((id) => Prisma.sql`${id}::uuid`))}]`;

/** Keeps only the chosen weekdays, cut in the report's own timezone, as a SQL condition. */
function dayFilter(column: Prisma.Sql, tz: string, days?: number[]): Prisma.Sql {
  if (!days || days.length === 0 || days.length === 7) return Prisma.empty;
  return Prisma.sql`AND EXTRACT(DOW FROM ${column} AT TIME ZONE ${tz})::int = ANY(ARRAY[${Prisma.join(days)}]::int[])`;
}

/** The calendar day an instant falls on in a zone, as `YYYY-MM-DD`, for grouping by day. */
function localDay(date: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** One line of the log as the screen reads it: the row, and whether its file is still there. */
export interface ReportLogRow {
  id: string; savedReportId: string | null; name: string; typeId: number; format: string;
  sizeBytes: number; sent: boolean; generatedBy: string | null; createdAt: Date; hasFile: boolean;
}

/**
 * What the log keeps of each file it records.
 *
 * A line in the log exists because a file was generated, so the bytes are written with the line and
 * the download hands back that file rather than rendering the report a second time. Two limits stop
 * the table turning into a file store: a file over 25 MB is logged but not kept, a file older
 * than 30 days is cleared on the next generation, and per-account and whole-log byte quotas
 * (report-limits.ts) clear the oldest files first. A line that has lost its file keeps its name, its
 * size and its time, and its download answers 410 instead of pretending to have it.
 */
const LOG_FILE_MAX_BYTES = 25 * 1024 * 1024;
const LOG_FILE_DAYS = 30;

/**
 * Report generation and the saved rows behind the reports screen.
 *
 * Every query is scoped twice: the account's vehicles are resolved first (`vehicleScope`), then the
 * query is given only those ids, so a report can never be asked for a vehicle the account cannot
 * see. The period is applied in the database, not after the fact, so the position partitions are
 * pruned by the same bounds the report prints.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The vehicles a request may report on: what it asked for, narrowed to what the account sees. */
  async resolveVehicles(actor: Actor | undefined, requested: string[]): Promise<ReportDevice[]> {
    const scope = await vehicleScope(this.prisma, actor);
    const allowed = (id: string) => scope === null || scope.includes(id);
    const wanted = requested.filter(allowed);
    const where = requested.length ? { id: { in: wanted } } : scope === null ? {} : { id: { in: scope } };
    const rows = await this.prisma.vehicle.findMany({ where, select: { id: true, name: true, plate: true }, orderBy: { name: 'asc' } });
    return rows.map((v) => ({ id: v.id, name: v.name, plate: v.plate }));
  }

  async build(input: GenerateInput, actor: Actor | undefined): Promise<ReportDoc> {
    // The DTO caps the list at the door; the service caps it again so no other caller can ask for
    // a whole-fleet-times-370-days report by naming every vehicle there is.
    if (input.vehicleIds.length > MAX_REPORT_VEHICLES) {
      throw new BadRequestException(`a report may name at most ${MAX_REPORT_VEHICLES} vehicles`);
    }
    const zoneVehicleIds = await vehicleScope(this.prisma, actor);
    const doc = await this.buildBody({ ...input, zoneVehicleIds }, actor);
    return withMetaColumns(doc, input.metaColumns ?? []);
  }

  private async buildBody(input: GenerateInput, actor: Actor | undefined): Promise<ReportDoc> {
    const type = reportTypeById(input.typeId);
    if (!type) throw new BadRequestException('unknown report type');
    const devices = await this.resolveVehicles(actor, input.vehicleIds);
    if (devices.length === 0) throw new BadRequestException('no vehicles');

    const needsPeriod = type.fields.includes('period');
    const to = input.to ?? new Date();
    const from = input.from ?? new Date(to.getTime() - 24 * 3600 * 1000);
    if (needsPeriod && to <= from) throw new BadRequestException('the period ends before it starts');
    if (needsPeriod) assertReportRange(from, to);
    const vehicleIds = devices.map((d) => d.id);

    const base = {
      typeId: type.id,
      typeAr: type.ar,
      typeEn: type.en,
      title: input.title?.trim() || (input.lang === 'ar' ? type.ar : type.en),
      lang: input.lang,
      from: needsPeriod ? from : null,
      to: needsPeriod ? to : null,
      offsetMinutes: offsetMinutes(needsPeriod ? from : to, input.tz),
      tz: input.tz,
      devices,
      generatedAt: new Date(),
    };

    switch (type.slug) {
      case 'drives_stops':
      case 'drives_stops_merged':
      case 'drives_stops_simple':
      case 'drives_stops_geofence':
      case 'drives_stops_drivers':
      case 'drives_stops_drivers_business':
      case 'drives_stops_drivers_private':
      case 'stops':
      case 'stops_filtered':
        return { ...base, ...(await this.movementReport(type, base, vehicleIds, from, to, input)) };
      case 'trip_statement':
        return { ...base, ...(await this.tripStatement(base, vehicleIds, from, to, input)) };
      case 'overspeed':
        return { ...base, ...(await this.overspeedReport(base, vehicleIds, from, to, input)) };
      case 'underspeed':
        return { ...base, ...(await this.underspeedReport(base, vehicleIds, from, to, input)) };
      case 'events':
        return { ...base, ...(await this.eventsReport(base, vehicleIds, from, to, input)) };
      case 'odometer':
        return { ...base, ...(await this.odometerReport(base, vehicleIds, from, to, input)) };
      case 'geofence_in_out':
      case 'geofence_24h':
      case 'geofence_ignition':
      case 'geofence_grouped':
      case 'overspeed_geofence':
        return { ...base, ...(await this.overspeedInZones(base, vehicleIds, from, to, input)) };
      case 'geofence_stops':
      case 'geofence_stops_transitions':
      case 'geofence_shift':
      case 'geofence_touch_all':
      case 'geofence_touch_all_2':
      case 'geofence_in_out_merged':
      case 'geofence_out':
      case 'geofence_in_out_drivers':
      case 'geofences':
        return { ...base, ...(await this.geofenceInOutReport(type.slug, base, vehicleIds, from, to, input)) };
      case 'devices_in_geofence':
        return { ...base, ...(await this.devicesInGeofence(base, vehicleIds, input)) };
      case 'speed_report':
        return { ...base, ...(await this.speedReport(base, vehicleIds, from, to, input)) };
      case 'overspeed_summary':
        return { ...base, ...(await this.overspeedSummary(base, vehicleIds, from, to, input)) };
      case 'ignition_on_off':
        return { ...base, ...(await this.ignitionReport(base, vehicleIds, from, to, input)) };
      case 'driving_time':
        return { ...base, ...(await this.drivingTimeReport(base, vehicleIds, from, to, input)) };
      case 'odometer_daily':
        return { ...base, ...(await this.odometerDailyReport(base, vehicleIds, from, to, input)) };
      case 'engine_hours_daily':
        return { ...base, ...(await this.engineHoursDailyReport(base, vehicleIds, from, to, input)) };
      case 'fuel_level':
      case 'temperature':
      case 'temperature_summary':
        return { ...base, ...(await this.sensorReport(type.slug, base, vehicleIds, from, to, input)) };
      case 'fuel_refill':
      case 'fuel_theft':
        return { ...base, ...(await this.fuelEventReport(type.slug, base, vehicleIds, from, to, input)) };
      case 'work_hours_daily':
      case 'driver_daily_distance':
      case 'engine_hours_chart':
      case 'object_log_simple':
        return { ...base, ...(await this.dailyReport(type.slug, base, vehicleIds, from, to, input)) };
      case 'commands_sent':
      case 'device_install':
      case 'device_install_offline':
      case 'load_unload':
      case 'roads':
      case 'roads_summary':
      case 'poi_stop_duration':
      case 'poi_idle_duration':
      case 'hotspots':
      case 'logical_sensors':
        return { ...base, ...notYetReport(type.slug) };
      case 'rag':
      case 'rag_2':
      case 'rag_driver':
      case 'rag_seatbelt':
      case 'rag_geofence':
        return { ...base, ...(await this.ragReport(type.slug, base, vehicleIds, from, to, input)) };
      case 'vehicle_log':
        return { ...base, ...(await this.vehicleLogReport(base, vehicleIds, from, to, input)) };
      case 'general_info':
      case 'general_info_merged':
      case 'general_info_merged_custom':
      case 'general_info_custom_2':
      case 'general_info_custom_3':
      case 'general_info_custom_4':
      case 'general_info_custom_5':
      case 'general_info_shift':
        return { ...base, ...(await this.generalInfoReport(type.slug, base, vehicleIds, from, to, input)) };
      case 'overspeed_selected':
        return { ...base, ...(await this.overspeedSelectedReport(base, vehicleIds, from, to, input)) };
      case 'travel_sheet':
      case 'trip_statement_business':
        return { ...base, ...(await this.tripSheetReport(type.slug, base, vehicleIds, from, to, input)) };
      case 'last_location':
        return { ...base, ...(await this.lastLocationReport(base, vehicleIds)) };
      case 'devices_offline':
        return { ...base, ...(await this.offlineReport(base, vehicleIds, from)) };
      default:
        // Registered, pickable, and honest: the structure is here, the source data is not stored
        // yet, so the file says so instead of printing an empty table that looks like a fault.
        return {
          ...base,
          columns: [],
          rows: [],
          summary: [],
          notice: {
            ar: 'لا توجد بيانات لهذا النوع بعد. النوع مسجّل وجاهز، وسيبدأ في إظهار الأرقام بمجرد أن نخزّن مصدرها.',
            en: 'There is no data for this report type yet. The type is registered and ready, and it will show figures as soon as we store their source.',
          },
        };
    }
  }

  // ---- the report types -------------------------------------------------------------------

  /**
   * The general-information family: seven types off one set of figures.
   *
   * The readings carry the speed, the odometer and the ignition bit, so one pass over them gives the
   * trip, the moving and standing time, the speeds, the stops and the engine hours. Overspeed runs
   * come from the alerts table and the geofence exits from the same place, both counted per day.
   */
  private async generalInfoReport(
    slug: string,
    base: DocBase,
    vehicleIds: string[],
    from: Date,
    to: Date,
    input: GenerateInput,
  ): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary' | 'totals' | 'summaryColumns'>> {
    const readings = await this.positionLog(vehicleIds, from, to, input);
    const limit = input.speedLimit ?? (await this.defaultSpeedLimit(vehicleIds)) ?? 120;
    const runs = await this.overspeedRuns(vehicleIds, from, to, limit, input);
    const exits = (await this.events(vehicleIds, from, to, input)).filter((e) => e.type === 'geofence_exit');
    const days = generalDays(
      readings.map((r) => ({ vehicleId: r.vehicleId, ts: r.ts, lat: r.lat, lon: r.lon, speedKmh: r.speedKmh, odometer: r.odometer, ignition: r.ignition })),
      {
        tz: base.tz,
        devices: base.devices.map((d) => ({ id: d.id, name: d.name })),
        overspeedAt: runs.map((r) => ({ vehicleId: r.vehicleId, ts: r.start })),
        geofenceExitAt: exits.map((e) => ({ vehicleId: e.vehicleId, ts: e.occurredAt })),
      },
    );
    const opts = { lang: base.lang, tz: base.tz };
    const kind: GeneralKind =
      slug === 'general_info' ? 'summary'
      : slug === 'general_info_merged' ? 'merged'
      : slug === 'general_info_merged_custom' ? 'merged_custom'
      : slug === 'general_info_custom_2' ? 'custom_2'
      : slug === 'general_info_custom_3' ? 'custom_3'
      : slug === 'general_info_custom_4' ? 'custom_4'
      : slug === 'general_info_shift' ? 'merged_custom'
      : 'custom_5';
    if (kind === 'summary') {
      // معلومات عامة is the panel alone: no table, so the document carries no columns at all. Its
      // eight trip figures fill the leading column and the four engine figures sit beside them.
      return { columns: [], rows: [], summary: generalInfoSummary(days, opts), summaryColumns: 8 };
    }
    const table = generalInfoTable(days, kind, opts);
    // معلومات عامة (وقت التناوب) asks for the shift beside the figures. The account carries no shift
    // window yet, so the sheet says that in one line rather than printing a window nobody set.
    const summary = slug === 'general_info_shift'
      ? [{ ar: 'وقت التناوب', en: 'Shift window', value: base.lang === 'ar' ? 'لا يوجد تناوب مضبوط على الحساب' : 'no shift is set on the account' }]
      : [];
    return { columns: table.columns, rows: table.rows, summary, totals: table.totals };
  }

  /** حركة وتوقف and التوقفات: the same segments, one of them filtered to the stops. */
  private async movementReport(
    type: ReportType, base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput,
  ): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const [trips, idle, odo] = await Promise.all([
      this.trips(vehicleIds, from, to, input),
      this.idleIntervals(vehicleIds, from, to),
      this.odometer(vehicleIds, from, to),
    ]);
    const segments = segmentsFor(trips, from, to, (input.minStopMinutes ?? 0) > 0 ? input.minStopMinutes! * 60 : undefined);
    const stopsOnly = type.slug === 'stops' || type.slug === 'stops_filtered';
    // The filtered list is the same list with the short stops left out: a stop that lasted a minute
    // is a traffic light, and a fleet manager reading stops wants the ones that cost him something.
    const filteredSeconds = (input.minStopMinutes ?? 0) > 0 ? input.minStopMinutes! * 60 : FILTERED_STOP_SECONDS;
    const shown = type.slug === 'stops_filtered'
      ? segments.filter((s) => s.kind === 'stopped' && (s.end.getTime() - s.start.getTime()) / 1000 >= filteredSeconds)
      : stopsOnly ? segments.filter((s) => s.kind === 'stopped') : segments;

    // 87 تم الدمج and 41 المبسط are the same segments with their own column sets; the tables live in
    // report-segments.ts so a render draws the same rows a request serves.
    if (type.slug === 'drives_stops_merged' || type.slug === 'drives_stops_simple') {
      const table = movementMergedTable(shown, idle, {
        devices: base.devices, tz: input.tz, lang: input.lang, simple: type.slug === 'drives_stops_simple',
      });
      // Their sheets print no block under these two, so neither does this.
      return { columns: table.columns, rows: table.rows, summary: [] };
    }

    // 18, 19, 21 and 22 are the same segments again, each in the column set their own file prints.
    if (['drives_stops_geofence', 'drives_stops_drivers', 'drives_stops_drivers_business', 'drives_stops_drivers_private'].includes(type.slug)) {
      const variant = type.slug === 'drives_stops_geofence' ? 'geofence' : 'drivers';
      const table = movementVariantTable(shown, idle, { devices: base.devices, tz: input.tz, lang: input.lang, variant });
      const sum = totals(segments);
      const idleTotal = idle.reduce((acc, i) => acc + (i.end.getTime() - i.start.getTime()) / 1000, 0);
      const summary = this.summaryFor(base, sum, segments.filter((sg) => sg.kind === 'stopped').length, idleTotal, odo);
      // Their card carries a سائق line rather than a column, and we have nobody to name: the line is
      // printed with a dash so the filter is visible and honest about what it holds.
      if (variant === 'drivers') summary.unshift({ ar: 'سائق', en: 'Driver', value: '—' });
      return { columns: table.columns, rows: table.rows, summary };
    }

    const withDevice = base.devices.length > 1;
    const table = movementTable(shown, idle, { devices: base.devices, tz: input.tz, lang: input.lang, stopsOnly, withDevice });
    const columns = table.columns;
    const rows = table.rows;

    const sum = totals(segments);
    const stopCount = type.slug === 'stops_filtered'
      ? shown.length
      : segments.filter((s) => s.kind === 'stopped').length;
    const idleTotal = idle.reduce((acc, i) => acc + (i.end.getTime() - i.start.getTime()) / 1000, 0);
    const summary = this.summaryFor(base, sum, stopCount, idleTotal, odo);
    if (type.slug === 'stops_filtered') {
      // The threshold the list was filtered by is part of the report, not a hidden setting.
      summary.unshift({ ar: 'الحد الأدنى للتوقف', en: 'Minimum stop', value: duration(filteredSeconds, input.lang) });
    }

    // 61 بيان الحركة للرحلة sets headerGroups: one عداد المسافات label over its two odometer
    // columns, with A and B named again below it, which is the two-row header the reference draws.
    return { columns, rows, summary };
  }

  /**
   * السرعة الزائدة - سجلات مركبة محددة: one vehicle's overspeed runs with the block above them.
   *
   * The runs are the same ones the overspeed report computes; the block adds what the period as a
   * whole says, from the same readings the general-information family reads.
   */
  private async overspeedSelectedReport(
    base: DocBase,
    vehicleIds: string[],
    from: Date,
    to: Date,
    input: GenerateInput,
  ): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary' | 'summaryColumns' | 'summaryFirst'>> {
    const limit = input.speedLimit ?? (await this.defaultSpeedLimit(vehicleIds)) ?? 120;
    const [runs, log] = await Promise.all([
      this.overspeedRuns(vehicleIds, from, to, limit, input),
      this.positionLog(vehicleIds, from, to, input),
    ]);
    const days = generalDays(
      log.map((r) => ({ vehicleId: r.vehicleId, ts: r.ts, lat: r.lat, lon: r.lon, speedKmh: r.speedKmh, odometer: r.odometer, ignition: r.ignition })),
      { tz: base.tz, devices: base.devices.map((d) => ({ id: d.id, name: d.name })) },
    );
    const merged = mergeDays(days)[0] ?? null;
    const table = overspeedSelectedTable(runs, limit, { lang: input.lang, tz: input.tz });
    const summary = overspeedSelectedSummary(merged, runs, limit, { lang: input.lang });
    // Their sheet puts the block above the rows, so this type draws it there.
    return { columns: table.columns, rows: table.rows, summary, summaryColumns: 6, summaryFirst: true };
  }

  /**
   * ورقة سفر مخصصة and بيان الحركة للرحلة: the same trips with different columns, so they share the
   * visit arithmetic; the odometer at each end comes from the readings themselves, because that is
   * where the device wrote it.
   */
  private async tripSheetReport(
    slug: string,
    base: DocBase,
    vehicleIds: string[],
    from: Date,
    to: Date,
    input: GenerateInput,
  ): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary' | 'summaryColumns' | 'headerGroups'>> {
    const trips = await this.trips(vehicleIds, from, to, input);
    // The odometer a trip started and ended on, from the readings that carried one.
    const log = await this.positionLog(vehicleIds, from, to, input);
    const odoByVehicle = new Map<string, Array<{ ts: number; odo: number }>>();
    for (const r of log) {
      if (r.odometer === null) continue;
      odoByVehicle.set(r.vehicleId, [...(odoByVehicle.get(r.vehicleId) ?? []), { ts: r.ts.getTime(), odo: r.odometer }]);
    }
    for (const list of odoByVehicle.values()) list.sort((a, b) => a.ts - b.ts);
    const odoAt = (vehicleId: string, at: Date): number | null => {
      const list = odoByVehicle.get(vehicleId);
      if (!list?.length) return null;
      let best: number | null = null;
      for (const entry of list) {
        if (entry.ts <= at.getTime()) best = entry.odo;
        else break;
      }
      // A trip that starts before the first reading with an odometer takes that first one: the
      // device wrote it at the start of the period, which is the closest true value there is.
      return best ?? list[0].odo;
    };
    const visits = tripVisits(trips, { devices: base.devices.map((d) => ({ id: d.id, name: d.name })), odoAt });
    const opts = { lang: input.lang, tz: input.tz };
    if (slug === 'travel_sheet') {
      const sheet = travelSheetTable(visits, opts);
      return { columns: sheet.columns, rows: sheet.rows, summary: sheet.summary };
    }
    const statement = tripStatementTable(visits, opts);
    return { columns: statement.columns, rows: statement.rows, summary: [], headerGroups: statement.headerGroups };
  }

  /** بيان الحركة للرحلة: one line per trip, with where it started and where it ended. */
  private async tripStatement(base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const trips = await this.trips(vehicleIds, from, to, input);
    const name = new Map(base.devices.map((d) => [d.id, d.name]));
    const columns: ReportColumn[] = [
      { key: 'date', ar: 'تاريخ', en: 'Date' },
      { key: 'duration', ar: 'مدة', en: 'Duration' },
      { key: 'from', ar: 'موقع A', en: 'Location A' },
      { key: 'to', ar: 'موقع B', en: 'Location B' },
      { key: 'distance', ar: 'طول الطريق', en: 'Route length', align: 'end' },
    ];
    if (base.devices.length > 1) columns.unshift({ key: 'device', ar: 'جهاز', en: 'Device' });

    const rows: Cell[][] = trips
      .slice()
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
      .map((t) => {
        const end = t.endedAt ?? to;
        const seconds = Math.max(0, (end.getTime() - t.startedAt.getTime()) / 1000);
        const row: Cell[] = [
          stamp(t.startedAt, input.tz),
          duration(seconds, input.lang),
          mapCell(t.startLat, t.startLon),
          mapCell(t.endLat, t.endLon),
          distanceCell(t.distanceM, input.lang),
        ];
        if (base.devices.length > 1) row.unshift(name.get(t.vehicleId) ?? '');
        return row;
      });
    const distance = trips.reduce((acc, t) => acc + t.distanceM, 0);
    const summary: SummaryItem[] = [
      { ar: 'عدد الرحلات', en: 'Trips', value: String(trips.length) },
      { ar: 'طول الطريق', en: 'Route length', value: `${km(distance)} km` },
    ];
    return { columns, rows, summary };
  }

  /** السرعة الزائدة: every run above the limit, with how long it lasted and how fast it got. */
  private async overspeedReport(base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const limit = input.speedLimit ?? (await this.defaultSpeedLimit(vehicleIds));
    if (!limit || limit <= 0) throw new BadRequestException('speed limit');
    const runs = await this.overspeedRuns(vehicleIds, from, to, limit, input);
    const name = new Map(base.devices.map((d) => [d.id, d.name]));
    const columns: ReportColumn[] = [
      { key: 'start', ar: 'بداية', en: 'Start' },
      { key: 'end', ar: 'النهاية', en: 'End' },
      { key: 'duration', ar: 'مدة', en: 'Duration' },
      { key: 'maxSpeed', ar: 'أقصى سرعة', en: 'Max speed', align: 'end' },
      { key: 'avgSpeed', ar: 'متوسط السرعة', en: 'Average speed', align: 'end' },
      { key: 'location', ar: 'الموقع', en: 'Location' },
    ];
    if (base.devices.length > 1) columns.unshift({ key: 'device', ar: 'جهاز', en: 'Device' });
    const rows: Cell[][] = runs.map((r) => {
      const row: Cell[] = [
        // Clock before the day, as its mirror أقل من السرعة المسموح بها prints them and as 47 already
        // does: two reports about the same runs should not stamp them differently.
        stampTimeFirst(r.start, input.tz),
        stampTimeFirst(r.end, input.tz),
        duration((r.end.getTime() - r.start.getTime()) / 1000, input.lang),
        speed(r.maxSpeed),
        speed(r.avgSpeed),
        mapCell(r.lat, r.lon),
      ];
      if (base.devices.length > 1) row.unshift(name.get(r.vehicleId) ?? '');
      return row;
    });
    const totalSeconds = runs.reduce((acc, r) => acc + (r.end.getTime() - r.start.getTime()) / 1000, 0);
    const summary: SummaryItem[] = [
      { ar: 'حد السرعة', en: 'Speed limit', value: speed(limit) },
      { ar: 'عدد مرات الزيادة', en: 'Overspeed count', value: String(runs.length) },
      { ar: 'مدة السرعة الزائدة', en: 'Overspeed duration', value: duration(totalSeconds, input.lang) },
      { ar: 'أقصى سرعة', en: 'Max speed', value: speed(runs.reduce((a, r) => Math.max(a, r.maxSpeed), 0)) },
    ];
    return { columns, rows, summary };
  }

  /** أقل من السرعة المسموح بها: the trips whose fastest reading stayed under the allowed speed. */
  private async underspeedReport(base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const limit = input.speedLimit ?? (await this.defaultSpeedLimit(vehicleIds));
    if (!limit || limit <= 0) throw new BadRequestException('speed limit');
    const rows = underspeedTrips(await this.trips(vehicleIds, from, to, input), limit, from, to);
    const table = underspeedTable(rows, { devices: base.devices, tz: input.tz, lang: input.lang });
    return { columns: table.columns, rows: table.rows, summary: underspeedSummary(rows) };
  }

  /** الأحداث: the alerts the platform raised, newest first. */
  private async eventsReport(base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const events = await this.events(vehicleIds, from, to, input);
    const name = new Map(base.devices.map((d) => [d.id, d.name]));
    const columns: ReportColumn[] = [
      { key: 'device', ar: 'جهاز', en: 'Device' },
      { key: 'time', ar: 'وقت', en: 'Time' },
      { key: 'event', ar: 'الحدث', en: 'Event' },
      { key: 'location', ar: 'الموقع', en: 'Location' },
    ];
    const rows: Cell[][] = events.map((e) => [
      name.get(e.vehicleId) ?? '',
      stamp(e.occurredAt, input.tz),
      alertLabel(e.type, input.lang),
      mapCell(e.lat, e.lon),
    ]);
    return {
      columns, rows,
      summary: [{ ar: 'عدد الأحداث', en: 'Events', value: String(events.length) }],
    };
  }

  /** عداد المسافات: the odometer the device reports, and the distance travelled in the period. */
  private async odometerReport(base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const [odo, trips] = await Promise.all([this.odometer(vehicleIds, from, to), this.trips(vehicleIds, from, to, input)]);
    const byVehicle = new Map(odo.map((o) => [o.vehicleId, o]));
    const travelled = new Map<string, number>();
    for (const t of trips) travelled.set(t.vehicleId, (travelled.get(t.vehicleId) ?? 0) + t.distanceM);

    const columns: ReportColumn[] = [
      { key: 'device', ar: 'جهاز', en: 'Device' },
      { key: 'start', ar: 'بداية', en: 'Start', align: 'end' },
      { key: 'end', ar: 'النهاية', en: 'End', align: 'end' },
      { key: 'distance', ar: 'مسافة', en: 'Distance', align: 'end' },
    ];
    const rows: Cell[][] = base.devices.map((d) => {
      const o = byVehicle.get(d.id);
      // Without a device odometer, the period's own distance is the honest answer; the two ends stay
      // a dash rather than a number invented from a distance.
      const distance = o?.firstOdo != null && o.lastOdo != null ? o.lastOdo - o.firstOdo : (travelled.get(d.id) ?? 0) / 1000;
      return [
        d.name,
        o?.firstOdo != null ? o.firstOdo.toFixed(2) : '—',
        o?.lastOdo != null ? o.lastOdo.toFixed(2) : '—',
        distance.toFixed(2),
      ];
    });
    const total = rows.reduce((acc, r) => acc + Number(r[3] ?? 0), 0);
    return { columns, rows, summary: [{ ar: 'المسافة الإجمالية', en: 'Total distance', value: `${total.toFixed(2)} km` }] };
  }

  /**
   * داخل و خارج المناطق الجغرافية: one line per stay inside a zone, with when it began, when it
   * ended, how long it lasted and how far the vehicle went while it was in there. The stays are read
   * from the readings themselves, so a stay that began before the period is counted from the start of
   * the period, and one still open at its end is counted up to the end and left without an exit time.
   */
  private async geofenceInOutReport(slug: string, base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary' | 'totals'>> {
    const [zones, log] = await Promise.all([
      this.prisma.geofence.findMany({
        where: zonesFor(input),
        select: {
          id: true, name: true, shape: true, centerLat: true, centerLon: true, radiusM: true, polygon: true,
          vehicles: { select: { vehicleId: true } },
        },
      }),
      this.positionLog(vehicleIds, from, to, input),
    ]);
    const shapes: ZoneShape[] = zones.map((z) => ({
      name: z.name, shape: z.shape, centerLat: z.centerLat, centerLon: z.centerLon, radiusM: z.radiusM,
      polygon: z.polygon, vehicleIds: z.vehicles.map((v) => v.vehicleId),
    }));
    const readings = log.map((r) => ({ vehicleId: r.vehicleId, ts: r.ts, lat: r.lat, lon: r.lon, ignition: r.ignition, speedKmh: r.speedKmh }));
    const opts = { lang: input.lang, tz: base.tz };
    if (slug === 'geofence_ignition') {
      const table = geofenceIgnitionTable(shapes, readings, opts);
      return { columns: table.columns, rows: table.rows, summary: [] };
    }
    if (slug === 'geofence_grouped') {
      const table = geofenceGroupedTable(shapes, readings, opts);
      return { columns: table.columns, rows: table.rows, totals: table.totals, summary: [] };
    }
    if (slug === 'geofence_shift') {
      // The account carries no shift window yet, so the deviations stay dashed and the report says so.
      const table = geofenceShiftTable(shapes, readings, base.devices.map((d) => ({ id: d.id, name: d.name })), opts, null);
      return { columns: table.columns, rows: table.rows, summary: table.summary };
    }
    if (slug === 'geofence_in_out_drivers') {
      // The same stays as 7, with the device named on every line; their sheet prints no totals row.
      const table = geofenceInOutTable(shapes, readings, opts);
      const name = new Map(base.devices.map((d) => [d.id, d.name]));
      const stays = shapes.flatMap((zone) => staysInside(zone, readings).map((stay) => ({ stay, device: name.get(stay.vehicleId) ?? '' })));
      return {
        columns: [{ key: 'device', ar: 'جهاز', en: 'Device' }, ...table.columns],
        rows: stays.map(({ stay, device }) => [
          device,
          stampTimeFirst(stay.start, base.tz),
          stay.end ? stampTimeFirst(stay.end, base.tz) : '—',
          duration(stay.seconds, input.lang),
          distanceCell(stay.metres, input.lang),
          stay.zone,
          mapCell(stay.lat, stay.lon),
        ]),
        summary: [],
      };
    }
    if (slug === 'geofence_out') {
      // The mirror of the stays: what the vehicle did while it was outside each zone.
      const table = geofenceOutsideTable(shapes, readings, base.devices.map((d) => ({ id: d.id, name: d.name })), opts);
      return { columns: table.columns, rows: table.rows, totals: table.totals, summary: [] };
    }
    if (slug === 'geofences') {
      // The zones themselves rather than what happened in them.
      const table = geofenceListingTable(shapes, opts);
      return { columns: table.columns, rows: table.rows, summary: [] };
    }
    if (slug === 'geofence_in_out_merged') {
      // The same stays as 7, with the day and the clock in their own columns.
      const table = geofenceMergedInOutTable(shapes, readings, base.devices.map((d) => ({ id: d.id, name: d.name })), opts);
      return { columns: table.columns, rows: table.rows, summary: [] };
    }
    if (slug === 'geofence_touch_all') {
      const table = geofenceTouchAllTable(shapes, readings, opts);
      return { columns: table.columns, rows: table.rows, summary: [] };
    }
    if (slug === 'geofence_touch_all_2') {
      const table = geofenceDailyTable(shapes, readings, base.devices.map((d) => ({ id: d.id, name: d.name })), opts);
      return { columns: table.columns, rows: table.rows, totals: table.totals, summary: [] };
    }
    if (slug === 'geofence_stops' || slug === 'geofence_stops_transitions') {
      const table = geofenceStopPivot(shapes, readings, base.devices.map((d) => ({ id: d.id, name: d.name })),
        { ...opts, withShift: slug === 'geofence_stops_transitions' });
      return { columns: table.columns, rows: table.rows, totals: table.totals, summary: [] };
    }
    const table = geofenceInOutTable(shapes, readings, opts);
    return { columns: table.columns, rows: table.rows, totals: table.totals, summary: [] };
  }

  /**
   * الأجهزة في السياج الجغرافي: which devices are inside a zone right now, one line per device and
   * zone. A zone is a polygon or a circle, and the test is done on the last position each device sent
   * rather than on the zone's own last known state, so the answer is where the device is now.
   */
  private async devicesInGeofence(base: DocBase, vehicleIds: string[], input?: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const [zones, seen] = await Promise.all([
      this.prisma.geofence.findMany({
        where: zonesFor(input),
        select: {
          id: true, name: true, shape: true, centerLat: true, centerLon: true, radiusM: true, polygon: true,
          vehicles: { select: { vehicleId: true } },
        },
      }),
      this.lastSeen(vehicleIds),
    ]);
    const name = new Map(base.devices.map((d) => [d.id, d.name]));
    const columns: ReportColumn[] = [
      { key: 'zone', ar: 'السياج الجغرافي', en: 'Geofence' },
      { key: 'device', ar: 'جهاز', en: 'Device' },
      { key: 'time', ar: 'وقت', en: 'Time' },
      { key: 'location', ar: 'الموقع', en: 'Location' },
    ];
    const rows: Cell[][] = [];
    for (const zone of zones.map((z) => ({ ...z, vehicleIds: z.vehicles.map((v) => v.vehicleId) })) as ZoneShape[]) {
      for (const device of seen) {
        if (device.lat === null || device.lon === null) continue;
        // A zone that lists vehicles applies to those vehicles; a zone that lists none applies to
        // all of them. Without this, a device would show up inside a fence it was never put in.
        const listed = zone.vehicleIds.length === 0 || zone.vehicleIds.includes(device.vehicleId);
        if (!listed) continue;
        if (!insideZone(zone, device.lat, device.lon)) continue;
        rows.push([
          zone.name,
          name.get(device.vehicleId) ?? '',
          stamp(device.seenAt, base.tz),
          mapCell(device.lat, device.lon),
        ]);
      }
    }
    rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const inside = new Set(rows.map((r) => String(r[1]))).size;
    return {
      columns, rows,
      summary: [
        { ar: 'عدد الأجهزة داخل سياج', en: 'Devices inside', value: String(inside) },
        { ar: 'عدد السياجات', en: 'Geofences', value: String(zones.length) },
      ],
    };
  }

  /**
   * تقرير السرعة: the reference's own shape, one line per reading above the limit. Each line carries
   * where the vehicle was, how long it stayed over, and the peak and average inside that run. The
   * driver and phone columns are dashes: we do not store drivers, so the column is built to take one
   * and says plainly that it has none.
   */
  private async speedReport(base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const limit = input.speedLimit ?? (await this.defaultSpeedLimit(vehicleIds));
    if (!limit || limit <= 0) throw new BadRequestException('speed limit');
    const runs = await this.overspeedRuns(vehicleIds, from, to, limit, input);
    const name = new Map(base.devices.map((d) => [d.id, d.name]));
    const columns: ReportColumn[] = [
      { key: 'index', ar: '#', en: '#', align: 'end' },
      { key: 'device', ar: 'جهاز', en: 'Device' },
      { key: 'time', ar: 'تاريخ', en: 'Date' },
      { key: 'location', ar: 'موقعك', en: 'Location' },
      { key: 'over', ar: 'مدة السرعة الزائدة', en: 'Time over the limit', align: 'end' },
      { key: 'maxSpeed', ar: 'اقصى سرعة', en: 'Peak speed', align: 'end' },
      { key: 'avgSpeed', ar: 'متوسط سرعة', en: 'Average speed', align: 'end' },
      { key: 'driver', ar: 'سائق', en: 'Driver' },
      { key: 'phone', ar: 'هاتف', en: 'Phone' },
      { key: 'description', ar: 'الوصف', en: 'Description' },
    ];
    const rows: Cell[][] = runs.map((r, i) => [
      String(i + 1),
      name.get(r.vehicleId) ?? '',
      // The reference prints the clock before the date in this column.
      `${stamp(r.start, base.tz).slice(11)} ${stamp(r.start, base.tz).slice(0, 10)}`,
      mapCell(r.lat, r.lon),
      duration((r.end.getTime() - r.start.getTime()) / 1000, input.lang),
      speed(r.maxSpeed),
      speed(r.avgSpeed),
      // No drivers are stored yet, so the two driver columns are dashes rather than a guess.
      '—',
      '—',
      '—',
    ]);
    // The reference's file carries no summary block under this list, so neither does ours.
    return { columns, rows, summary: [] };
  }

  /**
   * أكثر من مسرعة - ملخص: the reference's own shape, one line per violation. The columns it draws
   * come from driving-behaviour events: tampering marks, seat-belt use and a violation count. We do
   * not record those yet, so the columns are here and print a dash, and the summary says why. The
   * violations we can prove from what we do store are the runs above the limit, which is what fills
   * the rows.
   */
  private async overspeedSummary(base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const limit = input.speedLimit ?? (await this.defaultSpeedLimit(vehicleIds));
    if (!limit || limit <= 0) throw new BadRequestException('speed limit');
    const runs = await this.overspeedRuns(vehicleIds, from, to, limit, input);
    const plate = new Map(base.devices.map((d) => [d.id, d.plate ?? '—']));
    const columns: ReportColumn[] = [
      { key: 'index', ar: 'رقم', en: '#', align: 'end' },
      { key: 'date', ar: 'تاريخ', en: 'Date' },
      { key: 'plate', ar: 'لوحة', en: 'Plate' },
      { key: 'limit', ar: 'الحد الأقصى المسموح به للسرعة', en: 'Speed limit', align: 'end' },
      { key: 'duration', ar: 'المدة', en: 'Duration', align: 'end' },
      { key: 'overspeed', ar: 'O/S', en: 'O/S' },
      { key: 'overspeedFor', ar: 'مدة O/S', en: 'O/S duration', align: 'end' },
      { key: 'tamper', ar: 'علامات العبث', en: 'Tamper marks' },
      { key: 'violations', ar: 'عدد الانتهاكات', en: 'Violations', align: 'end' },
      { key: 'seatbelt', ar: 'استخدام حزام المقعد', en: 'Seat belt' },
      { key: 'comment', ar: 'تعليق', en: 'Comment' },
    ];
    const rows: Cell[][] = runs.map((r, i) => {
      const seconds = (r.end.getTime() - r.start.getTime()) / 1000;
      return [
        String(i + 1),
        // Their column carries the date alone; the clock sits in the row above it in their file, and
        // a date with a time in this column is too wide to print at this page width.
        stamp(r.start, base.tz).slice(0, 10),
        plate.get(r.vehicleId) ?? '—',
        String(limit),
        duration(seconds, input.lang),
        // A word, not the reference's own true/false: every line here is a run above the limit.
        input.lang === 'ar' ? 'نعم' : 'Yes',
        duration(seconds, input.lang),
        // Tampering, seat belt and the violation count come from behaviour events we do not record.
        '—',
        '—',
        '—',
        '—',
      ];
    });
    const totalSeconds = runs.reduce((a, r) => a + (r.end.getTime() - r.start.getTime()) / 1000, 0);
    return {
      columns, rows,
      summary: [
        { ar: 'حد السرعة', en: 'Speed limit', value: speed(limit) },
        { ar: 'عدد الانتهاكات', en: 'Violations', value: String(runs.length) },
        { ar: 'مدة السرعة الزائدة', en: 'Overspeed duration', value: duration(totalSeconds, input.lang) },
        // The three empty columns are a gap in what we store, and the report says so.
        { ar: 'ملاحظة', en: 'Note', value: input.lang === 'ar' ? 'علامات العبث وحزام المقعد غير مخزّنة بعد' : 'tampering and seat belt are not stored yet' },
      ],
    };
  }

  /**
   * السرعة الزائدة / حدود جغرافية: the runs above the limit that happened inside a zone. Their file
   * puts the zone first and the run beside it, with the driver column empty, which is the gap we have
   * everywhere drivers are asked for.
   */
  private async overspeedInZones(base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary' | 'totals'>> {
    const limit = input.speedLimit ?? (await this.defaultSpeedLimit(vehicleIds));
    if (!limit || limit <= 0) throw new BadRequestException('speed limit');
    const [runs, zones] = await Promise.all([
      this.overspeedRuns(vehicleIds, from, to, limit, input),
      this.prisma.geofence.findMany({
        where: zonesFor(input),
        select: {
          id: true, name: true, shape: true, centerLat: true, centerLon: true, radiusM: true, polygon: true,
          vehicles: { select: { vehicleId: true } },
        },
      }),
    ]);
    const shapes: ZoneShape[] = zones.map((z) => ({
      name: z.name, shape: z.shape, centerLat: z.centerLat, centerLon: z.centerLon, radiusM: z.radiusM,
      polygon: z.polygon, vehicleIds: z.vehicles.map((v) => v.vehicleId),
    }));
    const table = overspeedInZonesTable(shapes, runs, base.devices.map((d) => ({ id: d.id, name: d.name })), { lang: input.lang, tz: base.tz });
    return { columns: table.columns, rows: table.rows, totals: table.totals, summary: [] };
  }

  /**
   * الاشتعال: the reference's eight columns, one line per change of the ignition bit. Beside the
   * state and the place it carries how fast the vehicle was going, how far the trip it was in ran,
   * how long the engine then stayed in that state, and how long it had been stopped before the
   * change. The first reading of the period is a line too: it is the state the vehicle was found in,
   * and the durations it carries are the ones we can actually measure.
   */
  private async ignitionReport(base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const [readings, trips] = await Promise.all([
      this.ignitionReadings(vehicleIds, from, to, input),
      this.trips(vehicleIds, from, to, input),
    ]);
    const changes: IgnitionRow[] = [];
    const last = new Map<string, boolean>();
    for (const r of readings) {
      if (last.get(r.vehicleId) !== r.on) changes.push(r);
      last.set(r.vehicleId, r.on);
    }
    // Each vehicle's changes in order, so a line can measure back to the one before it.
    const byVehicle = new Map<string, IgnitionRow[]>();
    for (const c of changes) byVehicle.set(c.vehicleId, [...(byVehicle.get(c.vehicleId) ?? []), c]);

    const columns: ReportColumn[] = [
      { key: 'state', ar: 'الاشتعال داخل المحرك ايقاف / تشغيل', en: 'Ignition on/off' },
      { key: 'time', ar: 'وقت الحدث', en: 'Event time' },
      { key: 'speed', ar: 'السرعة', en: 'Speed', align: 'end' },
      { key: 'tripDistance', ar: 'مسافة الرحلة', en: 'Trip distance', align: 'end' },
      { key: 'engineOn', ar: 'المحرك يعمل', en: 'Engine on', align: 'end' },
      { key: 'stoppedFor', ar: 'توقفت عن', en: 'Stopped for', align: 'end' },
      { key: 'driver', ar: 'سائق', en: 'Driver' },
      { key: 'location', ar: 'موقعك', en: 'Location' },
    ];
    const rows: Cell[][] = changes
      .slice()
      .sort((a, b) => b.ts.getTime() - a.ts.getTime())
      .map((c) => {
        const trip = trips.find((t) => t.vehicleId === c.vehicleId && t.startedAt <= c.ts && (t.endedAt ?? to) >= c.ts);
        const list = byVehicle.get(c.vehicleId)!;
        const previous = list.filter((x) => x.ts < c.ts).pop();
        // Both durations measure the same gap, from the previous change to this one. On a line where
        // the engine went off, that gap is the run that just ended; on a line where it came on, it is
        // the stop that just ended. The other column is a dash on each, because the other interval is
        // not this line's to report.
        const gap = previous ? (c.ts.getTime() - previous.ts.getTime()) / 1000 : null;
        return [
          c.on ? (input.lang === 'ar' ? 'تشغيل' : 'On') : (input.lang === 'ar' ? 'ايقاف' : 'Off'),
          stamp(c.ts, base.tz),
          speed(c.speedKmh),
          trip ? distanceCell(trip.distanceM, input.lang) : '—',
          !c.on && gap !== null ? duration(gap, input.lang) : '—',
          c.on && gap !== null ? duration(gap, input.lang) : '—',
          // No drivers are stored yet.
          '—',
          mapCell(c.lat, c.lon),
        ];
      });
    return { columns, rows, summary: [] };
  }

  /**
   * وقت القيادة: how long each device was actually moving on each day, beside how long it stood.
   * The day is cut in the report's own timezone, and a segment that crosses midnight counts on the
   * day it started, which is the same rule the movement report uses for its own segments.
   */
  private async drivingTimeReport(base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const trips = await this.trips(vehicleIds, from, to, input);
    const segments = segmentsFor(trips, from, to);
    const byDay = new Map<string, { moving: number; stopped: number; metres: number }>();
    for (const s of segments) {
      const key = `${s.vehicleId}|${localDay(s.start, base.tz)}`;
      const acc = byDay.get(key) ?? { moving: 0, stopped: 0, metres: 0 };
      const seconds = (s.end.getTime() - s.start.getTime()) / 1000;
      if (s.kind === 'moving') {
        acc.moving += seconds;
        acc.metres += s.distanceM;
      } else {
        acc.stopped += seconds;
      }
      byDay.set(key, acc);
    }
    const columns: ReportColumn[] = [
      { key: 'device', ar: 'جهاز', en: 'Device' },
      { key: 'date', ar: 'تاريخ', en: 'Date' },
      { key: 'driving', ar: 'وقت القيادة', en: 'Driving time', align: 'end' },
      { key: 'stopped', ar: 'وقت التوقف', en: 'Stopped time', align: 'end' },
      { key: 'distance', ar: 'مسافة', en: 'Distance', align: 'end' },
    ];
    const rows: Cell[][] = [];
    let drivingTotal = 0;
    let metresTotal = 0;
    for (const d of base.devices) {
      const days = [...byDay.keys()]
        .filter((k) => k.startsWith(`${d.id}|`))
        .map((k) => k.slice(d.id.length + 1))
        .sort();
      for (const day of days) {
        const acc = byDay.get(`${d.id}|${day}`)!;
        drivingTotal += acc.moving;
        metresTotal += acc.metres;
        rows.push([
          d.name,
          day.split('-').reverse().join('-'),
          duration(acc.moving, input.lang),
          duration(acc.stopped, input.lang),
          distanceCell(acc.metres, input.lang),
        ]);
      }
    }
    return {
      columns, rows,
      summary: [
        { ar: 'مدة القيادة', en: 'Driving time', value: duration(drivingTotal, input.lang) },
        { ar: 'طول الطريق', en: 'Route length', value: `${km(metresTotal)} km` },
      ],
    };
  }

  /**
   * عداد المسافات يوميا: one line per device per day. The day is the report's own timezone, not UTC,
   * so a reading at 00:30 in Cairo belongs to the Cairo day it happened in. A day the device reported
   * but carried no odometer attribute keeps its line: the two ends are dashes and the distance is what
   * the trips that day covered, rather than a number invented from an odometer we never received.
   */
  private async odometerDailyReport(base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const [days, trips] = await Promise.all([this.dailyOdometer(vehicleIds, from, to, input), this.trips(vehicleIds, from, to, input)]);
    const byKey = new Map(days.map((d) => [`${d.vehicleId}|${d.day}`, d]));
    const tripKm = new Map<string, number>();
    for (const t of trips) {
      const key = `${t.vehicleId}|${localDay(t.startedAt, base.tz)}`;
      tripKm.set(key, (tripKm.get(key) ?? 0) + t.distanceM);
    }
    const keys = new Set<string>([...byKey.keys(), ...tripKm.keys()]);

    const columns: ReportColumn[] = [
      { key: 'device', ar: 'جهاز', en: 'Device' },
      { key: 'date', ar: 'تاريخ', en: 'Date' },
      { key: 'start', ar: 'بداية', en: 'Start', align: 'end' },
      { key: 'end', ar: 'النهاية', en: 'End', align: 'end' },
      { key: 'distance', ar: 'مسافة', en: 'Distance', align: 'end' },
    ];
    const rows: Cell[][] = [];
    let totalMetres = 0;
    for (const d of base.devices) {
      const itsDays = [...keys]
        .filter((k) => k.startsWith(`${d.id}|`))
        .map((k) => k.slice(d.id.length + 1))
        .sort();
      for (const day of itsDays) {
        const row = byKey.get(`${d.id}|${day}`);
        const metres = tripKm.get(`${d.id}|${day}`) ?? 0;
        const fromOdo = row?.firstOdo != null && row.lastOdo != null ? (row.lastOdo - row.firstOdo) * 1000 : null;
        const metresShown = fromOdo ?? metres;
        totalMetres += metresShown;
        rows.push([
          d.name,
          day.split('-').reverse().join('-'),
          row?.firstOdo != null ? row.firstOdo.toFixed(2) : '—',
          row?.lastOdo != null ? row.lastOdo.toFixed(2) : '—',
          distanceCell(metresShown, base.lang),
        ]);
      }
    }
    return {
      columns, rows,
      summary: [
        { ar: 'عدد الأيام', en: 'Days', value: String(rows.length) },
        { ar: 'المسافة الإجمالية', en: 'Total distance', value: `${km(totalMetres)} km` },
      ],
    };
  }

  /**
   * سجل السيارة: every position the device recorded in the period, oldest first, in the same
   * vocabulary the offline list uses. It is a log, so it can be long: it stops at the same ceiling
   * the events report uses and says so, rather than printing a file that quietly ends early.
   */
  private async vehicleLogReport(base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const log = await this.positionLog(vehicleIds, from, to, input);
    const name = new Map(base.devices.map((d) => [d.id, d.name]));
    const columns: ReportColumn[] = [
      { key: 'device', ar: 'جهاز', en: 'Device' },
      { key: 'time', ar: 'وقت', en: 'Time' },
      { key: 'location', ar: 'الموقع', en: 'Location' },
      { key: 'speed', ar: 'السرعة', en: 'Speed', align: 'end' },
      { key: 'altitude', ar: 'الارتفاع', en: 'Altitude', align: 'end' },
      { key: 'heading', ar: 'زاوية', en: 'Heading', align: 'end' },
      { key: 'satellites', ar: 'الأقمار', en: 'Satellites', align: 'end' },
      { key: 'odometer', ar: 'عداد المسافات', en: 'Odometer', align: 'end' },
    ];
    const rows: Cell[][] = log.map((r) => [
      name.get(r.vehicleId) ?? '',
      stamp(r.ts, base.tz),
      mapCell(r.lat, r.lon),
      speed(r.speedKmh),
      r.altitude == null ? '—' : `${Math.round(r.altitude)} m`,
      r.heading == null ? '—' : `${Math.round(r.heading)}°`,
      // A protocol that does not report a satellite count leaves this empty, which is not zero.
      r.satellites == null ? '—' : String(r.satellites),
      r.odometer == null ? '—' : r.odometer.toFixed(2),
    ]);
    const summary: SummaryItem[] = [
      { ar: 'عدد النقاط', en: 'Points', value: String(rows.length) },
      { ar: 'أقصى سرعة', en: 'Max speed', value: speed(log.reduce((a, r) => Math.max(a, r.speedKmh), 0)) },
    ];
    if (rows.length >= MAX_EVENT_ROWS) {
      summary.push({ ar: 'ملاحظة', en: 'Note', value: base.lang === 'ar' ? `أول ${MAX_EVENT_ROWS} نقطة` : `first ${MAX_EVENT_ROWS} points` });
    }
    return { columns, rows, summary };
  }

  /**
   * الموقع الأخير: where each device was the last time it reported. Three columns, the way the
   * reference draws it: the device, when it was last heard from, and the pair it sent. The type asks
   * for no period, and the report prints none rather than a range it does not honour.
   */
  private async lastLocationReport(base: DocBase, vehicleIds: string[]): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const seen = await this.lastSeen(vehicleIds);
    const name = new Map(base.devices.map((d) => [d.id, d.name]));
    const columns: ReportColumn[] = [
      { key: 'device', ar: 'جهاز', en: 'Device' },
      { key: 'last', ar: 'آخر اتصال', en: 'Last seen' },
      { key: 'coordinates', ar: 'الإحداثيات', en: 'Coordinates' },
    ];
    const rows: Cell[][] = seen
      .slice()
      .sort((a, b) => b.seenAt.getTime() - a.seenAt.getTime())
      .map((r) => [name.get(r.vehicleId) ?? '', stampDateFirst(r.seenAt, base.tz), mapCellLatFirst(r.lat, r.lon)]);
    return { columns, rows, summary: [{ ar: 'عدد الأجهزة', en: 'Devices', value: String(rows.length) }] };
  }

  /**
   * كائنات دون اتصال: one row per device that did not report once inside the period, carrying the
   * last position it did send and what that position said, in the reference's ten columns. A device
   * that never reported at all is offline too, and every cell it has nothing for is a dash rather
   * than a number invented for it.
   */
  private async offlineReport(base: DocBase, vehicleIds: string[], from: Date): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const seen = await this.lastSeen(vehicleIds);
    const byVehicle = new Map(seen.map((r) => [r.vehicleId, r]));
    const silent = base.devices.filter((d) => {
      const row = byVehicle.get(d.id);
      return !row || row.seenAt.getTime() < from.getTime();
    });
    const columns: ReportColumn[] = [
      { key: 'device', ar: 'جهاز', en: 'Device' },
      { key: 'time', ar: 'وقت', en: 'Time' },
      { key: 'location', ar: 'الموقع', en: 'Location' },
      { key: 'speed', ar: 'السرعة', en: 'Speed', align: 'end' },
      { key: 'altitude', ar: 'الارتفاع', en: 'Altitude', align: 'end' },
      { key: 'heading', ar: 'زاوية', en: 'Heading', align: 'end' },
      { key: 'for', ar: 'مدة', en: 'Duration', align: 'end' },
      { key: 'distance', ar: 'مسافة', en: 'Distance', align: 'end' },
      { key: 'odometer', ar: 'عداد المسافات', en: 'Odometer', align: 'end' },
      { key: 'engineHours', ar: 'ساعات المحرك', en: 'Engine hours', align: 'end' },
    ];
    const rows: Cell[][] = silent.map((d) => {
      const row = byVehicle.get(d.id);
      if (!row) return [d.name, '—', '—', '—', '—', '—', '—', '—', '—', '—'];
      return [
        d.name,
        stamp(row.seenAt, base.tz),
        mapCell(row.lat, row.lon),
        speed(row.speedKmh ?? 0),
        row.altitude == null ? '—' : `${Math.round(row.altitude)} m`,
        row.heading == null ? '—' : `${Math.round(row.heading)}°`,
        // How long the device has been quiet, counted from the moment the report was made.
        duration((base.generatedAt.getTime() - row.seenAt.getTime()) / 1000, base.lang),
        // Nothing reported inside the period, so the distance it covered there is not a zero we know.
        '—',
        row.odometer == null ? '—' : row.odometer.toFixed(2),
        // The device's engine hours are not stored yet, so the column says so rather than guess.
        '—',
      ];
    });
    return { columns, rows, summary: [{ ar: 'عدد الأجهزة دون اتصال', en: 'Devices offline', value: String(rows.length) }] };
  }

  /** Every reading that carried an ignition bit, oldest first, so the changes can be read off. */
  private async ignitionReadings(vehicleIds: string[], from: Date, to: Date, input?: GenerateInput): Promise<IgnitionRow[]> {
    const rows = await this.prisma.$queryRaw<Array<{ vehicleId: string; ts: Date; lat: number; lon: number; speedKmh: number; ignition: string | null }>>(Prisma.sql`
      SELECT p.vehicle_id AS "vehicleId", p.ts, p.lat, p.lon, p.speed_kmh AS "speedKmh",
             lower(p.attributes->>'ignition') AS "ignition"
      FROM positions p
      WHERE p.ts >= ${from} AND p.ts <= ${to}
        AND p.vehicle_id = ANY(${ids(vehicleIds)})
        AND p.attributes ? 'ignition' ${dayFilter(Prisma.sql`p.ts`, input?.tz ?? 'UTC', input?.weekdays)}
      ORDER BY p.vehicle_id, p.ts
      LIMIT ${MAX_EVENT_ROWS}
    `);
    return rows
      .filter((r) => r.ignition !== null)
      .map((r) => ({ vehicleId: r.vehicleId, ts: r.ts, lat: r.lat, lon: r.lon, speedKmh: r.speedKmh, on: ['true', '1', 'on'].includes(String(r.ignition)) }));
  }

  /** First and last odometer of each device's day, cut in the report's own timezone. */
  private async dailyOdometer(vehicleIds: string[], from: Date, to: Date, input?: GenerateInput): Promise<DailyOdoRow[]> {
    return this.prisma.$queryRaw<DailyOdoRow[]>(Prisma.sql`
      WITH readings AS (
        SELECT p.vehicle_id, p.ts, NULLIF(p.attributes->>'odometer', '')::float8 AS odo
        FROM positions p
        WHERE p.ts >= ${from} AND p.ts <= ${to}
          AND p.vehicle_id = ANY(${ids(vehicleIds)}) ${dayFilter(Prisma.sql`p.ts`, input?.tz ?? 'UTC', input?.weekdays)}
      )
      SELECT vehicle_id AS "vehicleId",
             (ts AT TIME ZONE ${input?.tz ?? 'UTC'})::date::text AS "day",
             count(*)::int AS "points",
             (array_agg(odo ORDER BY ts) FILTER (WHERE odo IS NOT NULL))[1] AS "firstOdo",
             (array_agg(odo ORDER BY ts DESC) FILTER (WHERE odo IS NOT NULL))[1] AS "lastOdo"
      FROM readings
      GROUP BY 1, 2
      ORDER BY 1, 2
    `);
  }

  /**
   * ساعات المحرك يوميا: the device's own hour meter at the start and the end of each day, and how far
   * it moved. A device that never reports the counter prints a dash in all three, which is not the
   * same statement as an engine that did not run.
   */
  private async engineHoursDailyReport(base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'totals' | 'summary'>> {
    const days = await this.dailyHours(vehicleIds, from, to, input);
    const table = engineHoursDailyTable(days, base.devices, { lang: input.lang });
    return { columns: table.columns, rows: table.rows, totals: table.totals, summary: [] };
  }

  /**
   * ساعات العمل يوميا, المسافة اليومية للسائق, ساعات المحرك يوميا رسم بياني and سجل الكائنات / مبسط.
   *
   * The three daily ones read the same per-day figures: when the engine first and last ran, how long it
   * ran for, and how far the vehicle went. The chart draws those hours as bars; the log prints the
   * readings themselves, newest first.
   */
  private async dailyReport(slug: string, base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary' | 'chart'>> {
    if (slug === 'object_log_simple') {
      const log = await this.positionLog(vehicleIds, from, to, input);
      const table = objectLogTable(log.map((r) => ({ vehicleId: r.vehicleId, ts: r.ts, lat: r.lat, lon: r.lon, speedKmh: r.speedKmh })), base.devices, { lang: input.lang, tz: base.tz });
      return { columns: table.columns, rows: table.rows, summary: [] };
    }
    const [work, trips] = await Promise.all([this.dailyEngine(vehicleIds, from, to, input), this.trips(vehicleIds, from, to, input)]);
    const byKey = new Map<string, WorkDay>();
    const day = (vehicleId: string, key: string): WorkDay => {
      const existing = byKey.get(`${vehicleId}|${key}`);
      if (existing) return existing;
      const fresh: WorkDay = { vehicleId, day: key, firstOn: null, lastOn: null, engineSeconds: null, metres: 0 };
      byKey.set(`${vehicleId}|${key}`, fresh);
      return fresh;
    };
    for (const w of work) {
      const d = day(w.vehicleId, w.day);
      d.firstOn = w.firstOn;
      d.lastOn = w.lastOn;
      d.engineSeconds = w.engineSeconds;
    }
    for (const t of trips) day(t.vehicleId, localDay(t.startedAt, base.tz)).metres += t.distanceM;
    const rows = [...byKey.values()].sort((a, b) => a.day.localeCompare(b.day) || a.vehicleId.localeCompare(b.vehicleId));
    if (slug === 'driver_daily_distance') {
      const table = dailyDistanceTable(rows, base.devices, { lang: input.lang });
      return { columns: table.columns, rows: table.rows, summary: table.summary };
    }
    const table = workHoursTable(rows, base.devices, { lang: input.lang, tz: base.tz });
    if (slug === 'engine_hours_chart') {
      return { columns: table.columns, rows: table.rows, summary: [], chart: engineHoursBars(rows) };
    }
    return { columns: table.columns, rows: table.rows, summary: [] };
  }

  /** The working day per device: the first and last reading that carried the ignition bit, and its span. */
  private async dailyEngine(vehicleIds: string[], from: Date, to: Date, input?: GenerateInput): Promise<Array<{ vehicleId: string; day: string; firstOn: Date | null; lastOn: Date | null; engineSeconds: number | null }>> {
    return this.prisma.$queryRaw(Prisma.sql`
      WITH on_readings AS (
        SELECT p.vehicle_id, p.ts,
               (p.ts AT TIME ZONE ${input?.tz ?? 'UTC'})::date::text AS day
        FROM positions p
        WHERE p.ts >= ${from} AND p.ts <= ${to}
          AND p.vehicle_id = ANY(${ids(vehicleIds)})
          AND lower(p.attributes->>'ignition') IN ('true', '1', 'on')
          ${dayFilter(Prisma.sql`p.ts`, input?.tz ?? 'UTC', input?.weekdays)}
      )
      SELECT vehicle_id AS "vehicleId", day,
             min(ts) AS "firstOn", max(ts) AS "lastOn",
             EXTRACT(EPOCH FROM (max(ts) - min(ts)))::float8 AS "engineSeconds"
      FROM on_readings
      GROUP BY 1, 2
      ORDER BY 2, 1
    `);
  }

  /**
   * The RAG family: the driving score, its four rates, and the counts behind them.
   *
   * One shape for all five, because their sheet is one shape: the device, the zone where the sheet is
   * per zone, the score, and the four counts with their rates. What separates the five is the column
   * that names who was driving or which fence the line belongs to, and for حزام المقعد a column we
   * have nothing to put in, which prints a dash and says why.
   */
  private async ragReport(slug: string, base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const limit = input.speedLimit ?? (await this.defaultSpeedLimit(vehicleIds)) ?? 120;
    const [trips, runs, log] = await Promise.all([
      this.trips(vehicleIds, from, to, input),
      this.overspeedRuns(vehicleIds, from, to, limit, input),
      this.positionLog(vehicleIds, from, to, input),
    ]);
    const readings: RagReading[] = log.map((r) => ({ vehicleId: r.vehicleId, ts: r.ts, speedKmh: r.speedKmh, heading: r.heading, lat: r.lat, lon: r.lon }));
    const distanceOf = (id: string) => trips.filter((t) => t.vehicleId === id).reduce((a, t) => a + t.distanceM, 0);

    let rows: RagRow[] = [];
    if (slug === 'rag_geofence') {
      const zones = await this.prisma.geofence.findMany({
        where: zonesFor(input),
        select: { id: true, name: true, shape: true, centerLat: true, centerLon: true, radiusM: true, polygon: true, vehicles: { select: { vehicleId: true } } },
      });
      const shapes: ZoneShape[] = zones.map((z) => ({
        name: z.name, shape: z.shape, centerLat: z.centerLat, centerLon: z.centerLon, radiusM: z.radiusM,
        polygon: z.polygon, vehicleIds: z.vehicles.map((v) => v.vehicleId),
      }));
      const zoneReadings = readings.map((r) => ({ vehicleId: r.vehicleId, ts: r.ts, lat: r.lat, lon: r.lon, speedKmh: r.speedKmh }));
      for (const zone of shapes) {
        const metres = staysInside(zone, zoneReadings).reduce((a, st) => a + st.metres, 0);
        const inside = readings.filter((r) => (zone.vehicleIds.length === 0 || zone.vehicleIds.includes(r.vehicleId)) && insideZone(zone, r.lat, r.lon));
        for (const device of base.devices) {
          const mine = inside.filter((r) => r.vehicleId === device.id);
          rows.push({
            device: device.name, zone: zone.name, distanceM: metres,
            overspeed: runs.filter((r) => r.vehicleId === device.id && insideZone(zone, r.lat ?? 0, r.lon ?? 0)).length,
            harsh: harshCounts(mine),
          });
        }
      }
    } else if (slug === 'rag_2') {
      // The second sheet reads the same counts a day at a time rather than once for the period.
      const days = new Map<string, RagReading[]>();
      for (const r of readings) {
        const key = `${r.vehicleId}|${localDay(r.ts, base.tz)}`;
        days.set(key, [...(days.get(key) ?? []), r]);
      }
      for (const device of base.devices) {
        for (const [key, list] of [...days.entries()].sort()) {
          if (!key.startsWith(`${device.id}|`)) continue;
          rows.push({
            device: `${device.name} · ${key.split('|')[1]}`,
            distanceM: distanceOf(device.id),
            overspeed: runs.filter((r) => r.vehicleId === device.id).length,
            harsh: harshCounts(list),
          });
        }
      }
    } else {
      rows = base.devices.map((device) => ({
        device: device.name,
        distanceM: distanceOf(device.id),
        overspeed: runs.filter((r) => r.vehicleId === device.id).length,
        harsh: harshCounts(readings, device.id),
      }));
    }

    const table = ragTable(rows, {
      lang: input.lang,
      withZone: slug === 'rag_geofence',
      withDriver: slug === 'rag_driver',
      withSeatbelt: slug === 'rag_seatbelt',
    });
    const summary = ragLegend({ lang: input.lang });
    if (slug === 'rag_seatbelt') {
      summary.unshift({
        ar: 'ملاحظة',
        en: 'Note',
        value: input.lang === 'ar' ? 'حزام المقعد غير مخزّن بعد' : 'seat belt is not stored yet',
      });
    }
    return { columns: table.columns, rows: table.rows, summary };
  }

  /**
   * مستوى الوقود and درجة الحرارة: the device's own trace over the period, drawn as a line, with the
   * figures the period says about it under it for the types that ask for them.
   *
   * Their own pages carry the chart and nothing else, so the summary is ours: 13 prints the line
   * alone, 77 the line and the block, which is what their names say about each other.
   */
  private async sensorReport(slug: string, base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'series' | 'summary'>> {
    const fuel = slug === 'fuel_level';
    const readings = await this.sensorReadings(vehicleIds, from, to, fuel ? 'fuel' : 'temperature', input);
    const device = base.devices[0];
    const series = device
      ? sensorSeries(readings, {
          vehicleId: device.id,
          title: fuel ? { ar: 'مستوى الوقود', en: 'Fuel level' } : { ar: 'درجة الحرارة', en: 'Temperature' },
          unit: fuel ? 'L' : '°C',
        })
      : null;
    const wanted = slug === 'temperature_summary' || slug === 'fuel_level';
    const mine = readings.filter((r) => !device || r.vehicleId === device.id);
    const seconds = mine.length > 1 ? (mine[mine.length - 1].ts.getTime() - mine[0].ts.getTime()) / 1000 : undefined;
    return {
      columns: [], rows: [],
      ...(series && series.points.length ? { series } : {}),
      summary: wanted ? sensorSummary(mine, { lang: input.lang, unit: fuel ? 'L' : '°C', seconds }) : [],
    };
  }

  /** اعادة تعبئة الوقود and سرقات الوقود: the rises and the falls in the same trace. */
  private async fuelEventReport(slug: string, base: DocBase, vehicleIds: string[], from: Date, to: Date, input: GenerateInput): Promise<Pick<ReportDoc, 'columns' | 'rows' | 'summary'>> {
    const readings = await this.sensorReadings(vehicleIds, from, to, 'fuel', input);
    const events = fuelEvents(readings, slug === 'fuel_refill' ? 'up' : 'down');
    const table = fuelEventTable(events, base.devices, { lang: input.lang, tz: base.tz, unit: 'L' });
    return { columns: table.columns, rows: table.rows, summary: table.summary };
  }

  /** One sensor's readings over the period, oldest first, from the attributes the device sends. */
  private async sensorReadings(vehicleIds: string[], from: Date, to: Date, key: 'fuel' | 'temperature', input?: GenerateInput): Promise<SensorReading[]> {
    const rows = await this.prisma.$queryRaw<Array<{ vehicleId: string; ts: Date; value: number }>>(Prisma.sql`
      SELECT p.vehicle_id AS "vehicleId", p.ts,
             NULLIF(p.attributes->>${key}, '')::float8 AS "value"
      FROM positions p
      WHERE p.ts >= ${from} AND p.ts <= ${to}
        AND p.vehicle_id = ANY(${ids(vehicleIds)})
        AND p.attributes ? ${key}
        AND NULLIF(p.attributes->>${key}, '') IS NOT NULL
        ${dayFilter(Prisma.sql`p.ts`, input?.tz ?? 'UTC', input?.weekdays)}
      ORDER BY p.ts
      LIMIT ${MAX_EVENT_ROWS}
    `);
    return rows;
  }

  /** First and last hour-meter reading of each device's day, cut in the report's own timezone. */
  private async dailyHours(vehicleIds: string[], from: Date, to: Date, input?: GenerateInput): Promise<DailyHoursRow[]> {
    return this.prisma.$queryRaw<DailyHoursRow[]>(Prisma.sql`
      WITH readings AS (
        SELECT p.vehicle_id, p.ts, NULLIF(p.attributes->>'hours', '')::float8 AS hours
        FROM positions p
        WHERE p.ts >= ${from} AND p.ts <= ${to}
          AND p.vehicle_id = ANY(${ids(vehicleIds)}) ${dayFilter(Prisma.sql`p.ts`, input?.tz ?? 'UTC', input?.weekdays)}
      )
      SELECT vehicle_id AS "vehicleId",
             (ts AT TIME ZONE ${input?.tz ?? 'UTC'})::date::text AS "day",
             count(*)::int AS "points",
             (array_agg(hours ORDER BY ts) FILTER (WHERE hours IS NOT NULL))[1] AS "firstHours",
             (array_agg(hours ORDER BY ts DESC) FILTER (WHERE hours IS NOT NULL))[1] AS "lastHours"
      FROM readings
      GROUP BY 1, 2
      ORDER BY 1, 2
    `);
  }

  /** Every position in the period, oldest first, for the vehicle log. */
  private async positionLog(vehicleIds: string[], from: Date, to: Date, input?: GenerateInput): Promise<LogRow[]> {
    return this.prisma.$queryRaw<LogRow[]>(Prisma.sql`
      SELECT p.vehicle_id AS "vehicleId", p.ts, p.lat, p.lon, p.speed_kmh AS "speedKmh",
             p.heading, p.altitude, p.satellites,
             NULLIF(p.attributes->>'odometer', '')::float8 AS "odometer",
             CASE WHEN lower(p.attributes->>'ignition') IN ('true', '1', 'on') THEN true
                  WHEN lower(p.attributes->>'ignition') IN ('false', '0', 'off') THEN false
                  ELSE NULL END AS "ignition"
      FROM positions p
      WHERE p.ts >= ${from} AND p.ts <= ${to}
        AND p.vehicle_id = ANY(${ids(vehicleIds)}) ${dayFilter(Prisma.sql`p.ts`, input?.tz ?? 'UTC', input?.weekdays)}
      ORDER BY p.vehicle_id, p.ts
      LIMIT ${MAX_EVENT_ROWS}
    `);
  }

  /** The last position each device reported, whatever the period: the two list reports read this. */
  private async lastSeen(vehicleIds: string[]): Promise<SeenRow[]> {
    return this.prisma.$queryRaw<SeenRow[]>(Prisma.sql`
      SELECT DISTINCT ON (p.vehicle_id)
             p.vehicle_id AS "vehicleId", p.ts AS "seenAt", p.speed_kmh AS "speedKmh",
             p.lat, p.lon, p.altitude, p.heading,
             NULLIF(p.attributes->>'odometer', '')::float8 AS "odometer"
      FROM positions p
      WHERE p.vehicle_id = ANY(${ids(vehicleIds)})
      ORDER BY p.vehicle_id, p.ts DESC
    `);
  }

  // ---- queries ----------------------------------------------------------------------------

  private async trips(vehicleIds: string[], from: Date, to: Date, input?: GenerateInput): Promise<TripRow[]> {
    return this.prisma.$queryRaw<TripRow[]>(Prisma.sql`
      SELECT t.vehicle_id AS "vehicleId",
             t.started_at AS "startedAt",
             COALESCE(t.ended_at, t.last_moving_at) AS "endedAt",
             t.ended_at AS "closedAt",
             t.distance_m AS "distanceM",
             t.max_speed_kmh AS "maxSpeedKmh",
             t.start_lat AS "startLat", t.start_lon AS "startLon",
             t.end_lat AS "endLat", t.end_lon AS "endLon",
             lead(t.started_at) OVER (PARTITION BY t.vehicle_id ORDER BY t.started_at) AS "nextStart"
      FROM trips t
      WHERE t.started_at >= ${from} AND t.started_at <= ${to}
        AND t.vehicle_id = ANY(${ids(vehicleIds)}) ${dayFilter(Prisma.sql`t.started_at`, input?.tz ?? 'UTC', input?.weekdays)}
      ORDER BY t.vehicle_id, t.started_at
    `);
  }

  /**
   * Engine-on standing still, as intervals. Only positions that carry an ignition reading take part:
   * a device that never reports ignition leaves the idle columns empty rather than zero, which is a
   * different statement.
   */
  private async idleIntervals(vehicleIds: string[], from: Date, to: Date): Promise<IdleInterval[]> {
    const rows = await this.prisma.$queryRaw<IdleRow[]>(Prisma.sql`
      WITH readings AS (
        SELECT p.vehicle_id, p.ts,
               CASE WHEN p.speed_kmh <= 1 AND lower(p.attributes->>'ignition') IN ('true', '1', 'on') THEN 1 ELSE 0 END AS idle
        FROM positions p
        WHERE p.ts >= ${from} AND p.ts <= ${to}
          AND p.vehicle_id = ANY(${ids(vehicleIds)})
          AND p.attributes ? 'ignition'
      ),
      flagged AS (
        SELECT vehicle_id, ts, idle, lag(idle) OVER (PARTITION BY vehicle_id ORDER BY ts) AS previous FROM readings
      ),
      islands AS (
        SELECT vehicle_id, ts, idle,
               sum(CASE WHEN idle IS DISTINCT FROM COALESCE(previous, 0) THEN 1 ELSE 0 END)
                 OVER (PARTITION BY vehicle_id ORDER BY ts) AS grp
        FROM flagged
      )
      SELECT vehicle_id AS "vehicleId", min(ts) AS "start", max(ts) AS "end"
      FROM islands
      WHERE idle = 1
      GROUP BY vehicle_id, grp
      ORDER BY 1, 2
    `);
    return rows;
  }

  private async odometer(vehicleIds: string[], from: Date, to: Date): Promise<OdometerRow[]> {
    return this.prisma.$queryRaw<OdometerRow[]>(Prisma.sql`
      WITH readings AS (
        SELECT p.vehicle_id, p.ts, NULLIF(p.attributes->>'odometer', '')::float8 AS odo
        FROM positions p
        WHERE p.ts >= ${from} AND p.ts <= ${to}
          AND p.vehicle_id = ANY(${ids(vehicleIds)})
          AND p.attributes ? 'odometer'
      )
      SELECT vehicle_id AS "vehicleId",
             (array_agg(odo ORDER BY ts) FILTER (WHERE odo IS NOT NULL))[1] AS "firstOdo",
             (array_agg(odo ORDER BY ts DESC) FILTER (WHERE odo IS NOT NULL))[1] AS "lastOdo"
      FROM readings
      GROUP BY vehicle_id
    `);
  }

  /** Runs above the limit: one row per continuous stretch, split where the readings pause. */
  private async overspeedRuns(vehicleIds: string[], from: Date, to: Date, limit: number, input?: GenerateInput): Promise<OverspeedRow[]> {
    return this.prisma.$queryRaw<OverspeedRow[]>(Prisma.sql`
      WITH over AS (
        SELECT p.vehicle_id, p.ts, p.speed_kmh, p.lat, p.lon,
               CASE WHEN p.ts - lag(p.ts) OVER (PARTITION BY p.vehicle_id ORDER BY p.ts) > interval '5 minutes'
                      OR lag(p.ts) OVER (PARTITION BY p.vehicle_id ORDER BY p.ts) IS NULL
                    THEN 1 ELSE 0 END AS brk
        FROM positions p
        WHERE p.ts >= ${from} AND p.ts <= ${to}
          AND p.vehicle_id = ANY(${ids(vehicleIds)})
          AND p.speed_kmh > ${limit} ${dayFilter(Prisma.sql`p.ts`, input?.tz ?? 'UTC', input?.weekdays)}
      ),
      islands AS (
        SELECT *, sum(brk) OVER (PARTITION BY vehicle_id ORDER BY ts) AS grp FROM over
      )
      SELECT vehicle_id AS "vehicleId",
             min(ts) AS "start", max(ts) AS "end",
             max(speed_kmh) AS "maxSpeed", avg(speed_kmh) AS "avgSpeed",
             (array_agg(lat ORDER BY ts))[1] AS "lat",
             (array_agg(lon ORDER BY ts))[1] AS "lon"
      FROM islands
      GROUP BY vehicle_id, grp
      ORDER BY 2 DESC
    `);
  }

  private async events(vehicleIds: string[], from: Date, to: Date, input?: GenerateInput): Promise<EventRow[]> {
    return this.prisma.$queryRaw<EventRow[]>(Prisma.sql`
      SELECT a.vehicle_id AS "vehicleId", a.type::text AS "type", a.occurred_at AS "occurredAt",
             a.lat, a.lon
      FROM alerts a
      WHERE a.occurred_at >= ${from} AND a.occurred_at <= ${to}
        AND a.vehicle_id = ANY(${ids(vehicleIds)}) ${dayFilter(Prisma.sql`a.occurred_at`, input?.tz ?? 'UTC', input?.weekdays)}
      ORDER BY a.occurred_at DESC
      LIMIT ${MAX_EVENT_ROWS}
    `);
  }

  /** The limit the fleet itself is configured with, when the form left it empty. */
  private async defaultSpeedLimit(vehicleIds: string[]): Promise<number | null> {
    const rows = await this.prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { speedLimitKmh: true } });
    const values = rows.map((r) => r.speedLimitKmh).filter((v): v is number => typeof v === 'number' && v > 0);
    return values.length ? Math.min(...values) : null;
  }

  private summaryFor(
    base: DocBase, sum: ReturnType<typeof totals>, stopCount: number, idleSeconds: number, odo: OdometerRow[],
  ): SummaryItem[] {
    const lang = base.lang;
    const first = odo.reduce<number | null>((acc, o) => (o.firstOdo == null ? acc : acc === null ? o.firstOdo : Math.min(acc, o.firstOdo)), null);
    const last = odo.reduce<number | null>((acc, o) => (o.lastOdo == null ? acc : acc === null ? o.lastOdo : Math.max(acc, o.lastOdo)), null);
    const items: SummaryItem[] = [
      { ar: 'طول الطريق', en: 'Route length', value: `${km(sum.distanceM)} km` },
      { ar: 'مدة التحرك', en: 'Moving time', value: duration(sum.movingSeconds, lang) },
      { ar: 'مدة التوقف', en: 'Stopped time', value: duration(sum.stoppedSeconds, lang) },
      { ar: 'أقصى سرعة', en: 'Max speed', value: speed(sum.maxSpeedKmh) },
      { ar: 'متوسط السرعة', en: 'Average speed', value: speed(sum.avgSpeedKmh) },
      { ar: 'المحرك خامل', en: 'Engine idle', value: idleSeconds > 0 ? duration(idleSeconds, lang) : '—' },
      // The reference prints its own untranslated key here. A reader gets a word, not a key.
      { ar: 'عدد التوقفات', en: 'Stops', value: String(stopCount) },
    ];
    if (first !== null) items.push({ ar: 'عداد المسافات بداية', en: 'Odometer start', value: first.toFixed(1) });
    if (last !== null) items.push({ ar: 'عداد المسافات نهاية', en: 'Odometer end', value: last.toFixed(1) });
    return items;
  }

  // ---- saved reports and the log ----------------------------------------------------------

  /** Saved rows belong to the account that saved them; an admin manages all of them. */
  async listSaved(actor: Actor | undefined) {
    const where = actor?.role === 'admin' ? {} : { createdBy: actor?.sub ?? NOBODY };
    return this.prisma.savedReport.findMany({ where, orderBy: { createdAt: 'desc' } });
  }

  async createSaved(dto: SavedReportInput, actor: Actor | undefined) {
    this.assertSaved(dto);
    return this.prisma.savedReport.create({
      data: {
        name: dto.name.trim(),
        typeId: dto.typeId,
        format: dto.format,
        fromAt: dto.fromAt ?? null,
        toAt: dto.toAt ?? null,
        vehicleIds: dto.vehicleIds,
        speedLimit: dto.speedLimit ?? null,
        skipEmpty: dto.skipEmpty ?? false,
        addresses: dto.addresses ?? true,
        zonesInstead: dto.zonesInstead ?? false,
        emails: dto.emails ?? [],
        schedule: dto.schedule ?? 'none',
        scheduleTime: dto.scheduleTime ?? null,
        scheduleDay: dto.scheduleDay ?? null,
        createdBy: actor?.sub ?? null,
      },
    });
  }

  /** Another account's row is answered as missing, like a vehicle outside the scope. */
  private async assertOwnSaved(id: string, actor: Actor | undefined): Promise<void> {
    const row = await this.prisma.savedReport.findUnique({ where: { id }, select: { createdBy: true } });
    if (!row || (actor?.role !== 'admin' && (!actor || row.createdBy !== actor.sub))) throw new NotFoundException();
  }

  async updateSaved(id: string, dto: SavedReportInput, actor: Actor | undefined) {
    await this.assertOwnSaved(id, actor);
    this.assertSaved(dto);
    return this.prisma.savedReport.update({
      where: { id },
      data: {
        name: dto.name.trim(),
        typeId: dto.typeId,
        format: dto.format,
        fromAt: dto.fromAt ?? null,
        toAt: dto.toAt ?? null,
        vehicleIds: dto.vehicleIds,
        speedLimit: dto.speedLimit ?? null,
        skipEmpty: dto.skipEmpty ?? false,
        addresses: dto.addresses ?? true,
        zonesInstead: dto.zonesInstead ?? false,
        emails: dto.emails ?? [],
        schedule: dto.schedule ?? 'none',
        scheduleTime: dto.scheduleTime ?? null,
        scheduleDay: dto.scheduleDay ?? null,
      },
    });
  }

  async deleteSaved(id: string, actor: Actor | undefined): Promise<void> {
    await this.assertOwnSaved(id, actor);
    await this.prisma.savedReport.delete({ where: { id } });
  }

  async listLogs(actor: Actor | undefined): Promise<ReportLogRow[]> {
    // The file is not selected: a list of 200 lines must not carry 200 files. `hasFile` is answered
    // from the column without detoasting it, so the screen can grey out a download it cannot make.
    const scope = actor && actor.role === 'admin'
      ? Prisma.empty
      : Prisma.sql`WHERE generated_by = ${actor?.sub ?? null}::uuid`;
    return this.prisma.$queryRaw<ReportLogRow[]>(Prisma.sql`
      SELECT id::text AS "id",
             saved_report_id::text AS "savedReportId",
             name,
             type_id AS "typeId",
             format,
             size_bytes AS "sizeBytes",
             sent,
             generated_by::text AS "generatedBy",
             created_at AS "createdAt",
             (file_bytes IS NOT NULL) AS "hasFile"
      FROM report_logs
      ${scope}
      ORDER BY created_at DESC
      LIMIT 200
    `);
  }

  async logGeneration(
    entry: {
      name: string; typeId: number; format: string; sizeBytes: number; savedReportId?: string | null;
      contentType?: string | null; bytes?: Buffer | null;
    },
    actor: Actor | undefined,
  ) {
    const keep = !!entry.bytes && entry.bytes.length > 0 && entry.bytes.length <= LOG_FILE_MAX_BYTES;
    await this.prisma.$transaction(async (tx) => {
      // One quota pass at a time: two generations racing would each measure the same total and
      // both keep their file past the quota.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(771204002)`;
      const created = await tx.reportLog.create({
        data: {
          name: entry.name,
          typeId: entry.typeId,
          format: entry.format,
          sizeBytes: entry.sizeBytes,
          contentType: entry.contentType ?? null,
          // Copied out of the Buffer: Prisma's Bytes is a plain Uint8Array over its own ArrayBuffer, and
          // a Node Buffer can be a window onto a shared pool.
          fileBytes: keep && entry.bytes ? new Uint8Array(entry.bytes) : null,
          savedReportId: entry.savedReportId ?? null,
          generatedBy: actor?.sub ?? null,
        },
        select: { id: true },
      });
      // The retention window is applied on a write we were making anyway, so it needs no timer. Only
      // rows that still hold a file are touched, and the created_at index bounds the scan.
      await tx.$executeRaw(Prisma.sql`
        UPDATE report_logs SET file_bytes = NULL
        WHERE file_bytes IS NOT NULL AND created_at < now() - make_interval(days => ${LOG_FILE_DAYS})
      `);
      // The stored-file quotas: the newest file is the one just written, so the oldest files are
      // cleared (their lines stay, their downloads answer 410) until the account's total - and then
      // the whole log's - is back inside its bound. A single file over a quota is not kept at all:
      // clearing everything older still leaves it past the bound.
      if (keep && entry.bytes) {
        await this.clearOldestFiles(tx, actor?.sub ?? null, REPORT_LOG_QUOTA_BYTES, created.id);
        await this.clearOldestFiles(tx, undefined, REPORT_LOG_GLOBAL_QUOTA_BYTES, created.id);
      }
    });
  }

  /**
   * Clears the oldest stored files in one scope (`undefined` = the whole log, a uuid or null = one
   * account's) until the scope's stored bytes fit `quotaBytes`. The file that triggered the pass
   * is cleared last: if it alone is over the quota it goes too, and nothing is kept past the bound.
   */
  private async clearOldestFiles(
    tx: Prisma.TransactionClient, generatedBy: string | null | undefined, quotaBytes: number, newestId: string,
  ): Promise<void> {
    const scope = generatedBy === undefined
      ? Prisma.empty
      : Prisma.sql`AND generated_by IS NOT DISTINCT FROM ${generatedBy}::uuid`;
    const rows = await tx.$queryRaw<Array<{ id: string; bytes: number }>>(Prisma.sql`
      SELECT id::text AS id, octet_length(file_bytes)::int AS bytes
      FROM report_logs
      WHERE file_bytes IS NOT NULL ${scope}
      ORDER BY created_at ASC, id ASC
    `);
    let total = rows.reduce((sum, row) => sum + row.bytes, 0);
    if (total <= quotaBytes) return;
    const clear: string[] = [];
    // Oldest first, the newest file only when nothing older is left to clear.
    const ordered = [...rows.filter((row) => row.id !== newestId), ...rows.filter((row) => row.id === newestId)];
    for (const row of ordered) {
      if (total <= quotaBytes) break;
      clear.push(row.id);
      total -= row.bytes;
    }
    if (clear.length) {
      await tx.reportLog.updateMany({ where: { id: { in: clear } }, data: { fileBytes: null } });
    }
  }

  /**
   * One logged file, exactly as it was generated. A line the account cannot see is answered as
   * missing, the way a vehicle outside its scope is, and a line whose file was never kept or has
   * aged out answers 410: the line exists, the file does not.
   */
  async logFile(id: string, actor: Actor | undefined): Promise<{ name: string; contentType: string; bytes: Buffer }> {
    const row = await this.prisma.reportLog.findUnique({
      where: { id },
      select: { name: true, format: true, contentType: true, fileBytes: true, generatedBy: true },
    });
    if (!row) throw new NotFoundException();
    if (actor && actor.role !== 'admin' && row.generatedBy !== actor.sub) throw new NotFoundException();
    if (!row.fileBytes || row.fileBytes.length === 0) {
      throw new GoneException('the file for this log line was not kept');
    }
    return {
      name: row.name,
      contentType: row.contentType ?? reportFormat(row.format)?.mime ?? 'application/octet-stream',
      bytes: Buffer.from(row.fileBytes),
    };
  }

  /** Removes one line of the log, and with it the file that line holds. */
  async deleteLog(id: string, actor: Actor | undefined): Promise<void> {
    const row = await this.prisma.reportLog.findUnique({ where: { id }, select: { generatedBy: true } });
    if (!row) throw new NotFoundException();
    if (actor && actor.role !== 'admin' && row.generatedBy !== actor.sub) throw new NotFoundException();
    await this.prisma.reportLog.delete({ where: { id } });
  }

  private assertSaved(dto: SavedReportInput): void {
    if (!dto.name?.trim()) throw new BadRequestException('name');
    const type = reportTypeById(dto.typeId);
    if (!type) throw new BadRequestException('unknown report type');
    if (!dto.format) throw new BadRequestException('format');
    if (!dto.vehicleIds?.length) throw new BadRequestException('devices');
    if (dto.vehicleIds.length > MAX_REPORT_VEHICLES) {
      throw new BadRequestException(`a report may name at most ${MAX_REPORT_VEHICLES} vehicles`);
    }
  }
}

export interface SavedReportInput {
  name: string;
  typeId: number;
  format: string;
  fromAt?: Date | null;
  toAt?: Date | null;
  vehicleIds: string[];
  speedLimit?: number | null;
  skipEmpty?: boolean;
  addresses?: boolean;
  zonesInstead?: boolean;
  emails?: string[];
  schedule?: string;
  scheduleTime?: string | null;
  scheduleDay?: number | null;
}

/** The fields every report shares, so each type's builder takes one shape. */
export type DocBase = Pick<ReportDoc, 'typeId' | 'typeAr' | 'typeEn' | 'title' | 'lang' | 'from' | 'to' | 'offsetMinutes' | 'tz' | 'devices' | 'generatedAt'>;

/** The catalog, for a screen that would rather read it from the api than from a copy. */
export const reportCatalog = () => REPORT_TYPES;

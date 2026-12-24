/**
 * The general-information family's arithmetic, with no server in it.
 *
 * Seven report types share one set of figures and differ only in which of them they print and
 * whether they print a row per day or one row per device: بداية الطريق، نهاية الطريق، طول الطريق،
 * مدة التحرك، مدة التوقف، اقصى سرعة، متوسط السرعة، عدد السرعة الزائدة، ساعات المحرك، المحرك يعمل،
 * المحرك خامل، وقف العدد، عداد المسافات. The figures are computed once here, so the seven reports
 * cannot drift apart, and a render draws the same function the request calls.
 *
 * A figure we do not record is a dash, never a zero: a zero reads as a measurement.
 */

import { Cell, ReportColumn, SummaryItem, distanceCell, duration, mapCellLatFirst, speed, stamp } from './report-doc';
import { isPlausiblePosition, odometerMetres, plausibleStepMetres } from './report-distance';

/** One reading, as the device sent it. */
export interface GeneralReading {
  vehicleId: string;
  ts: Date;
  lat: number;
  lon: number;
  speedKmh: number | null;
  odometer: number | null;
  ignition: boolean | null;
}

/** A day of one device's readings, boiled down to the figures the family prints. */
export interface GeneralDay {
  vehicleId: string;
  device: string;
  /** The local calendar day, `YYYY-MM-DD`. */
  day: string;
  start: Date | null;
  end: Date | null;
  /** The first and last reading of the moving time, which is the trip the reference prints. */
  movingStart: Date | null;
  movingEnd: Date | null;
  metres: number;
  movingSeconds: number;
  stoppedSeconds: number;
  maxSpeed: number | null;
  avgSpeed: number | null;
  overspeedCount: number;
  stopCount: number;
  /** Null when the device never sent the ignition bit, which is not the same as a stopped engine. */
  engineSeconds: number | null;
  engineOnSeconds: number | null;
  idleSeconds: number | null;
  /** The first odometer the day carried, which with `odometer` is the distance the device counted. */
  odometerStart: number | null;
  odometer: number | null;
  geofenceExits: number;
  startLat: number | null;
  startLon: number | null;
  endLat: number | null;
  endLon: number | null;
}

/** A stop shorter than this is a light, not a stop. */
const MIN_STOP_SECONDS = 60;

const dayIn = (date: Date, tz: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

/** Metres between two readings on the sphere, which is exact enough for a distance a driver reads. */
export function metresBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * One day per device, in the order the readings arrived.
 *
 * Each interval belongs to the day its earlier reading falls on, so a device that runs past midnight
 * does not double count the crossing. Moving and standing are split on the speed of the earlier
 * reading: it is the only thing we know about the interval between two readings.
 */
export function generalDays(
  readings: GeneralReading[],
  opts: {
    tz: string;
    devices: Array<{ id: string; name: string }>;
    overspeedAt?: Array<{ vehicleId: string; ts: Date }>;
    geofenceExitAt?: Array<{ vehicleId: string; ts: Date }>;
  },
): GeneralDay[] {
  const deviceName = new Map(opts.devices.map((d) => [d.id, d.name]));
  const byVehicle = new Map<string, GeneralReading[]>();
  for (const r of readings) byVehicle.set(r.vehicleId, [...(byVehicle.get(r.vehicleId) ?? []), r]);

  const out: GeneralDay[] = [];
  for (const [vehicleId, list] of byVehicle) {
    // A reading at 0,0 is a device without a fix, not a place: it is dropped before it can open a
    // day, name a start or end point, or draw a leg across the map.
    const sorted = list
      .filter((r) => isPlausiblePosition(r.lat, r.lon))
      .sort((a, b) => a.ts.getTime() - b.ts.getTime());
    const days = new Map<string, GeneralDay>();
    const dayFor = (date: Date): GeneralDay => {
      const key = dayIn(date, opts.tz);
      let day = days.get(key);
      if (!day) {
        day = {
          vehicleId, device: deviceName.get(vehicleId) ?? '', day: key,
          start: null, end: null, movingStart: null, movingEnd: null,
          metres: 0, movingSeconds: 0, stoppedSeconds: 0,
          maxSpeed: null, avgSpeed: null, overspeedCount: 0, stopCount: 0,
          engineSeconds: null, engineOnSeconds: null, idleSeconds: null,
          odometerStart: null, odometer: null, geofenceExits: 0,
          startLat: null, startLon: null, endLat: null, endLon: null,
        };
        days.set(key, day);
      }
      return day;
    };

    let runStart: Date | null = null;
    let runSeconds = 0;
    for (let i = 0; i < sorted.length; i++) {
      const r = sorted[i];
      const day = dayFor(r.ts);
      if (!day.start) {
        day.start = r.ts;
        day.startLat = r.lat;
        day.startLon = r.lon;
      }
      day.end = r.ts;
      day.endLat = r.lat;
      day.endLon = r.lon;
      if (r.speedKmh !== null && (day.maxSpeed === null || r.speedKmh > day.maxSpeed)) day.maxSpeed = r.speedKmh;
      if (r.odometer !== null) {
        if (day.odometerStart === null) day.odometerStart = r.odometer;
        day.odometer = r.odometer;
      }

      const next = sorted[i + 1];
      if (!next) break;
      const gap = (next.ts.getTime() - r.ts.getTime()) / 1000;
      const moving = (r.speedKmh ?? 0) > 1;
      // An interval that belongs to another day is the next day's opening, not this day's tail.
      const sameDay = dayIn(next.ts, opts.tz) === day.day;
      if (!sameDay) continue;
      day.metres += plausibleStepMetres(metresBetween(r.lat, r.lon, next.lat, next.lon), gap);
      if (moving) {
        day.movingSeconds += gap;
        if (!day.movingStart) day.movingStart = r.ts;
        day.movingEnd = next.ts;
        if (runStart) {
          if (runSeconds >= MIN_STOP_SECONDS) day.stopCount += 1;
          runStart = null;
          runSeconds = 0;
        }
      } else {
        day.stoppedSeconds += gap;
        if (!runStart) runStart = r.ts;
        runSeconds += gap;
      }
      if (r.ignition === true) {
        day.engineSeconds = (day.engineSeconds ?? 0) + gap;
        if (moving) day.engineOnSeconds = (day.engineOnSeconds ?? 0) + gap;
        else day.idleSeconds = (day.idleSeconds ?? 0) + gap;
      } else if (r.ignition === false) {
        // A reading that carries the bit is what makes the figure a measurement rather than a gap.
        day.engineSeconds = day.engineSeconds ?? 0;
        day.engineOnSeconds = day.engineOnSeconds ?? 0;
        day.idleSeconds = day.idleSeconds ?? 0;
      }
    }
    for (const day of days.values()) {
      if (runStart && runSeconds >= MIN_STOP_SECONDS) day.stopCount += 1;
      // The odometer is what the vehicle counted; the positions are the fallback for a device that
      // sends none. Its distance also sets the average, so a day cannot read 6,349 km/h.
      day.metres = odometerMetres(day.odometerStart, day.odometer) ?? day.metres;
      day.avgSpeed = day.movingSeconds > 0 ? (day.metres / day.movingSeconds) * 3.6 : null;
    }
    out.push(...days.values());
  }

  for (const hit of opts.overspeedAt ?? []) {
    const day = out.find((d) => d.vehicleId === hit.vehicleId && d.day === dayIn(hit.ts, opts.tz));
    if (day) day.overspeedCount += 1;
  }
  for (const hit of opts.geofenceExitAt ?? []) {
    const day = out.find((d) => d.vehicleId === hit.vehicleId && d.day === dayIn(hit.ts, opts.tz));
    if (day) day.geofenceExits += 1;
  }

  return out.sort((a, b) => a.device.localeCompare(b.device) || a.day.localeCompare(b.day));
}

/** Every day of one device added into one row, for the types that print a row per device. */
export function mergeDays(days: GeneralDay[]): GeneralDay[] {
  const byDevice = new Map<string, GeneralDay[]>();
  for (const d of days) byDevice.set(d.vehicleId, [...(byDevice.get(d.vehicleId) ?? []), d]);
  const out: GeneralDay[] = [];
  for (const [vehicleId, list] of byDevice) {
    const sorted = [...list].sort((a, b) => a.day.localeCompare(b.day));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const engine = sorted.some((d) => d.engineSeconds !== null);
    out.push({
      vehicleId,
      device: first.device,
      day: first.day,
      start: first.start,
      end: last.end,
      movingStart: sorted.find((d) => d.movingStart)?.movingStart ?? null,
      movingEnd: [...sorted].reverse().find((d) => d.movingEnd)?.movingEnd ?? null,
      metres: sorted.reduce((a, d) => a + d.metres, 0),
      movingSeconds: sorted.reduce((a, d) => a + d.movingSeconds, 0),
      stoppedSeconds: sorted.reduce((a, d) => a + d.stoppedSeconds, 0),
      maxSpeed: sorted.reduce<number | null>((a, d) => (d.maxSpeed === null ? a : a === null ? d.maxSpeed : Math.max(a, d.maxSpeed)), null),
      avgSpeed: null,
      overspeedCount: sorted.reduce((a, d) => a + d.overspeedCount, 0),
      stopCount: sorted.reduce((a, d) => a + d.stopCount, 0),
      engineSeconds: engine ? sorted.reduce((a, d) => a + (d.engineSeconds ?? 0), 0) : null,
      engineOnSeconds: engine ? sorted.reduce((a, d) => a + (d.engineOnSeconds ?? 0), 0) : null,
      idleSeconds: engine ? sorted.reduce((a, d) => a + (d.idleSeconds ?? 0), 0) : null,
      odometerStart: sorted.find((d) => d.odometerStart !== null)?.odometerStart ?? null,
      odometer: [...sorted].reverse().find((d) => d.odometer !== null)?.odometer ?? null,
      geofenceExits: sorted.reduce((a, d) => a + d.geofenceExits, 0),
      startLat: first.startLat,
      startLon: first.startLon,
      endLat: last.endLat,
      endLon: last.endLon,
    });
  }
  for (const row of out) {
    // Across several days the two ends of the period's odometer cover the whole distance, which is
    // the same number the days add up to and does not inherit a day's rounding.
    row.metres = odometerMetres(row.odometerStart, row.odometer) ?? row.metres;
    row.avgSpeed = row.movingSeconds > 0 ? (row.metres / row.movingSeconds) * 3.6 : null;
  }
  return out.sort((a, b) => a.device.localeCompare(b.device));
}

/** `2026-12-21`, year first, the way the daily types print their date column. */
const dayCell = (day: string): Cell => day;

const dash: Cell = '—';

const time = (value: Date | null, tz: string): Cell => (value ? stamp(value, tz) : dash);
const dur = (value: number | null, lang: 'ar' | 'en'): Cell => (value === null ? dash : duration(value, lang));
const spd = (value: number | null): Cell => (value === null ? dash : speed(value));
/** The odometer is already kilometres, so it is printed as it arrives rather than through `km`. */
const odo = (value: number | null): Cell => (value === null ? dash : `km ${value.toFixed(2)}`);

export type GeneralKind = 'summary' | 'merged' | 'merged_custom' | 'custom_2' | 'custom_3' | 'custom_4' | 'custom_5';

/**
 * The twelve figures of معلومات عامة, two to a row the way the reference lays them out: the right
 * column reads the trip, the left column reads the engine and the odometer.
 */
export function generalInfoSummary(days: GeneralDay[], opts: { lang: 'ar' | 'en'; tz: string }): SummaryItem[] {
  const row = mergeDays(days)[0];
  if (!row) return [];
  const { lang, tz } = opts;
  const pair = (ar: string, en: string, value: Cell): SummaryItem => ({ ar, en, value: String(value) });
  return [
    pair('بداية الطريق', 'Trip start', time(row.start, tz)),
    pair('ساعات المحرك', 'Engine hours', dur(row.engineSeconds, lang)),
    pair('نهاية الطريق', 'Trip end', time(row.end, tz)),
    pair('المحرك يعمل', 'Engine running', dur(row.engineOnSeconds, lang)),
    pair('طول الطريق', 'Trip length', distanceCell(row.metres, lang)),
    pair('المحرك خامل', 'Engine idle', dur(row.idleSeconds, lang)),
    pair('مدة التحرك', 'Moving time', dur(row.movingSeconds, lang)),
    pair('عداد المسافات', 'Odometer', odo(row.odometer)),
    pair('مدة التوقف', 'Stopped time', dur(row.stoppedSeconds, lang)),
    pair('اقصى سرعة', 'Max speed', spd(row.maxSpeed)),
    pair('متوسط السرعة', 'Average speed', spd(row.avgSpeed)),
    pair('عدد السرعة الزائدة', 'Overspeed count', String(row.overspeedCount)),
  ];
}

/**
 * The table for one of the six tabular types. The columns are theirs, in their order, and the
 * per-day types print one row per day while the merged ones print one row per device.
 */
export function generalInfoTable(
  days: GeneralDay[],
  kind: Exclude<GeneralKind, 'summary'>,
  opts: { lang: 'ar' | 'en'; tz: string },
): { columns: ReportColumn[]; rows: Cell[][]; totals?: Cell[] } {
  const { lang, tz } = opts;
  const column = (key: string, ar: string, en: string, align?: 'end'): ReportColumn => ({ key, ar, en, align });
  const device = column('device', 'جهاز', 'Device');
  const date = column('date', 'تاريخ', 'Date');
  const tripStart = column('tripStart', 'بداية الطريق', 'Trip start');
  const tripEnd = column('tripEnd', 'نهاية الطريق', 'Trip end');
  const tripLength = column('tripLength', 'طول الطريق', 'Trip length', 'end');
  const moving = column('moving', 'مدة التحرك', 'Moving time', 'end');
  const stopped = column('stopped', 'مدة التوقف', 'Stopped time', 'end');
  const stops = column('stops', 'وقف العدد', 'Stop count', 'end');
  const maxSpeed = column('maxSpeed', 'اقصى سرعة', 'Max speed', 'end');
  const avgSpeed = column('avgSpeed', 'متوسط السرعة', 'Average speed', 'end');
  const overspeed = column('overspeed', 'عدد السرعة الزائدة', 'Overspeed count', 'end');
  const odometer = column('odometer', 'عداد المسافات', 'Odometer', 'end');
  const idle = column('idle', 'الخمول', 'Idle', 'end');
  const engineOn = column('engineOn', 'المحرك يعمل', 'Engine running', 'end');
  const engineHours = column('engineHours', 'ساعات المحرك', 'Engine hours', 'end');
  const tripTime = column('tripTime', 'وقت الرحلة', 'Trip time', 'end');
  const overspeedRun = column('overspeedRun', 'تجاوز السرعة', 'Overspeed', 'end');
  const distance = column('distance', 'المسافة المقطوعة', 'Distance covered', 'end');
  const movingStart = column('movingStart', 'وقت بدء الرحلة', 'Trip started', 'end');
  const movingEnd = column('movingEnd', 'وقت نهاية الرحلة', 'Trip ended', 'end');
  const geofenceExits = column('geofenceExits', 'الخروج خارج السياج الجغرافي', 'Geofence exits', 'end');

  const perDay = (row: GeneralDay): Cell[] => [
    dayCell(row.day), dur(row.stoppedSeconds, lang), dur(row.idleSeconds, lang), dur(row.engineOnSeconds, lang),
    dur(row.engineSeconds, lang), dur(row.movingSeconds, lang), String(row.overspeedCount),
    distanceCell(row.metres, lang), time(row.movingStart, tz), time(row.movingEnd, tz),
  ];
  const dailyColumns = [date, stopped, idle, engineOn, engineHours, tripTime, overspeedRun, distance, movingStart, movingEnd];

  switch (kind) {
    case 'merged': {
      const columns = [device, tripStart, tripEnd, tripLength, moving, stopped, maxSpeed, avgSpeed, overspeed,
        column('fuelUsed', 'استهلاك الوقود', 'Fuel used', 'end'), column('fuelCost', 'تكلفة الوقود', 'Fuel cost', 'end')];
      const rows = mergeDays(days).map((row) => [
        row.device, time(row.start, tz), time(row.end, tz), distanceCell(row.metres, lang),
        dur(row.movingSeconds, lang), dur(row.stoppedSeconds, lang), spd(row.maxSpeed), spd(row.avgSpeed),
        String(row.overspeedCount),
        // Fuel is not stored: a dash says so, and a zero would read as a measured empty tank.
        dash, dash,
      ]);
      return { columns, rows };
    }
    case 'merged_custom': {
      // Per day, no totals row: the reference's own file for this type has one day and no sum.
      return { columns: dailyColumns, rows: days.map(perDay) };
    }
    case 'custom_3': {
      const rows = days.map(perDay);
      return { columns: dailyColumns, rows, totals: dailyTotals(days, lang) };
    }
    case 'custom_2': {
      const columns = [device, tripStart, tripEnd, tripLength, moving, stopped, stops, maxSpeed, avgSpeed, overspeed, odometer];
      const rows = mergeDays(days).map((row) => [
        row.device, time(row.start, tz), time(row.end, tz), distanceCell(row.metres, lang),
        dur(row.movingSeconds, lang), dur(row.stoppedSeconds, lang), String(row.stopCount),
        spd(row.maxSpeed), spd(row.avgSpeed), String(row.overspeedCount), odo(row.odometer),
      ]);
      const merged = mergeDays(days);
      return {
        columns, rows,
        totals: [
          'المجموع', dash, dash,
          distanceCell(merged.reduce((a, r) => a + r.metres, 0), lang),
          duration(merged.reduce((a, r) => a + r.movingSeconds, 0), lang),
          duration(merged.reduce((a, r) => a + r.stoppedSeconds, 0), lang),
          String(merged.reduce((a, r) => a + r.stopCount, 0)),
          dash, dash,
          String(merged.reduce((a, r) => a + r.overspeedCount, 0)),
          dash,
        ],
      };
    }
    case 'custom_4': {
      const columns = [device, tripLength, stops, tripStart, tripEnd, engineOn, idle, stopped, engineHours];
      const merged = mergeDays(days);
      const rows = merged.map((row) => [
        row.device, distanceCell(row.metres, lang), String(row.stopCount), time(row.start, tz), time(row.end, tz),
        dur(row.engineOnSeconds, lang), dur(row.idleSeconds, lang), dur(row.stoppedSeconds, lang), dur(row.engineSeconds, lang),
      ]);
      const anyEngine = merged.some((r) => r.engineSeconds !== null);
      return {
        columns, rows,
        totals: [
          'المجموع', distanceCell(merged.reduce((a, r) => a + r.metres, 0), lang),
          String(merged.reduce((a, r) => a + r.stopCount, 0)), dash, dash,
          anyEngine ? duration(merged.reduce((a, r) => a + (r.engineOnSeconds ?? 0), 0), lang) : dash,
          anyEngine ? duration(merged.reduce((a, r) => a + (r.idleSeconds ?? 0), 0), lang) : dash,
          duration(merged.reduce((a, r) => a + r.stoppedSeconds, 0), lang),
          anyEngine ? duration(merged.reduce((a, r) => a + (r.engineSeconds ?? 0), 0), lang) : dash,
        ],
      };
    }
    case 'custom_5': {
      const columns = [
        device, tripLength, stops,
        column('startDate', 'بداية', 'Start', 'end'), column('startPlace', 'يبدأ في مكان', 'Starts at'),
        column('endDate', 'النهاية', 'End', 'end'), column('endPlace', 'الموقف النهائي', 'Ends at'),
        engineOn, geofenceExits, stopped, engineHours, odometer,
      ];
      const merged = mergeDays(days);
      const rows = merged.map((row) => [
        row.device, distanceCell(row.metres, lang), String(row.stopCount),
        time(row.start, tz), mapCellLatFirst(row.startLat, row.startLon),
        time(row.end, tz), mapCellLatFirst(row.endLat, row.endLon),
        dur(row.engineOnSeconds, lang), String(row.geofenceExits), dur(row.stoppedSeconds, lang),
        dur(row.engineSeconds, lang), odo(row.odometer),
      ]);
      const anyEngine = merged.some((r) => r.engineSeconds !== null);
      return {
        columns, rows,
        totals: [
          'المجموع', distanceCell(merged.reduce((a, r) => a + r.metres, 0), lang),
          String(merged.reduce((a, r) => a + r.stopCount, 0)), dash, dash, dash, dash,
          anyEngine ? duration(merged.reduce((a, r) => a + (r.engineOnSeconds ?? 0), 0), lang) : dash,
          String(merged.reduce((a, r) => a + r.geofenceExits, 0)),
          duration(merged.reduce((a, r) => a + r.stoppedSeconds, 0), lang),
          anyEngine ? duration(merged.reduce((a, r) => a + (r.engineSeconds ?? 0), 0), lang) : dash,
          dash,
        ],
      };
    }
  }
}

/** The sums the per-day types print under their rows: time and distance add, a timestamp does not. */
function dailyTotals(days: GeneralDay[], lang: 'ar' | 'en'): Cell[] {
  const anyEngine = days.some((d) => d.engineSeconds !== null);
  return [
    'المجموع',
    duration(days.reduce((a, d) => a + d.stoppedSeconds, 0), lang),
    anyEngine ? duration(days.reduce((a, d) => a + (d.idleSeconds ?? 0), 0), lang) : dash,
    anyEngine ? duration(days.reduce((a, d) => a + (d.engineOnSeconds ?? 0), 0), lang) : dash,
    anyEngine ? duration(days.reduce((a, d) => a + (d.engineSeconds ?? 0), 0), lang) : dash,
    duration(days.reduce((a, d) => a + d.movingSeconds, 0), lang),
    String(days.reduce((a, d) => a + d.overspeedCount, 0)),
    distanceCell(days.reduce((a, d) => a + d.metres, 0), lang),
    dash, dash,
  ];
}

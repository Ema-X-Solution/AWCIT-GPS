/**
 * The geofence reports' arithmetic, with no server in it.
 *
 * A zone is a polygon or a circle, and a stay inside one is read from the readings the device sent:
 * where a reading is inside, the time to the next reading is time spent inside, and the distance
 * between two inside readings is distance covered inside. Keeping this here rather than in the
 * service is what lets the same function draw a fixture and serve a request, so a render shows the
 * code's own numbers instead of numbers typed beside it.
 */

import { Cell, ReportColumn, distanceCell, duration, mapCell, stamp } from './report-doc';

export interface ZoneShape {
  name: string;
  shape: string;
  centerLat: number | null;
  centerLon: number | null;
  radiusM: number | null;
  polygon: unknown;
  /** The vehicles the zone was put on. Empty means the zone applies to every vehicle. */
  vehicleIds: string[];
}

export interface ZoneReading {
  vehicleId: string;
  ts: Date;
  lat: number;
  lon: number;
  /** The ignition bit when the device sent one: null when it never did. */
  ignition?: boolean | null;
}

export interface Stay {
  vehicleId: string;
  zone: string;
  start: Date;
  /** Null while the vehicle was still inside at the end of the period. */
  end: Date | null;
  seconds: number;
  /** How much of the stay the engine was running for, and how much it stood. Null when the device
   *  never sent the bit, which is a different statement from a stop of zero. */
  secondsOn: number | null;
  secondsOff: number | null;
  metres: number;
  lat: number;
  lon: number;
}

/** A zone's polygon points, in the shape the geofence editor stores them. */
export function zonePoints(polygon: unknown): Array<{ lat: number; lon: number }> {
  if (!Array.isArray(polygon)) return [];
  return polygon
    .map((p) => (p && typeof p === 'object' ? { lat: Number((p as { lat: unknown }).lat), lon: Number((p as { lon: unknown }).lon) } : null))
    .filter((p): p is { lat: number; lon: number } => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lon));
}

/** Ray casting: a point is inside when a line east of it crosses the polygon an odd number of times. */
export function insidePolygon(lat: number, lon: number, points: Array<{ lat: number; lon: number }>): boolean {
  if (points.length < 3) return false;
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    const straddles = a.lat > lat !== b.lat > lat;
    if (straddles && lon < ((b.lon - a.lon) * (lat - a.lat)) / (b.lat - a.lat) + a.lon) inside = !inside;
  }
  return inside;
}

/** Metres between two points, for the circle-shaped zones and for distance inside a zone. */
export function metresBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Whether a point sits inside a zone, whichever shape the zone is. */
export function insideZone(zone: ZoneShape, lat: number, lon: number): boolean {
  if (zone.shape === 'circle' && zone.centerLat !== null && zone.centerLon !== null && zone.radiusM) {
    return metresBetween(zone.centerLat, zone.centerLon, lat, lon) <= zone.radiusM;
  }
  return insidePolygon(lat, lon, zonePoints(zone.polygon));
}

/** Every stay inside the zone, in order, for the readings of the vehicles the zone applies to. */
export function staysInside(zone: ZoneShape, readings: ZoneReading[]): Stay[] {
  const byVehicle = new Map<string, ZoneReading[]>();
  for (const r of readings) {
    if (zone.vehicleIds.length && !zone.vehicleIds.includes(r.vehicleId)) continue;
    byVehicle.set(r.vehicleId, [...(byVehicle.get(r.vehicleId) ?? []), r]);
  }
  const stays: Stay[] = [];
  for (const [vehicleId, list] of byVehicle) {
    const sorted = [...list].sort((a, b) => a.ts.getTime() - b.ts.getTime());
    let open: Stay | null = null;
    let previous: ZoneReading | null = null;
    // Whether any reading of the open stay carried the bit; a stay without one has no split to give.
    let seenIgnition = false;
    for (const r of sorted) {
      const inside = insideZone(zone, r.lat, r.lon);
      if (inside && !open) {
        open = { vehicleId, zone: zone.name, start: r.ts, end: null, seconds: 0, secondsOn: 0, secondsOff: 0, metres: 0, lat: r.lat, lon: r.lon };
        seenIgnition = false;
      }
      if (inside && open && previous && insideZone(zone, previous.lat, previous.lon)) {
        const gap = (r.ts.getTime() - previous.ts.getTime()) / 1000;
        open.seconds += gap;
        if (previous.ignition === true) {
          seenIgnition = true;
          open.secondsOn = (open.secondsOn ?? 0) + gap;
        } else if (previous.ignition === false) {
          seenIgnition = true;
          open.secondsOff = (open.secondsOff ?? 0) + gap;
        }
        open.metres += metresBetween(previous.lat, previous.lon, r.lat, r.lon);
      }
      if (!inside && open) {
        open.end = r.ts;
        if (!seenIgnition) { open.secondsOn = null; open.secondsOff = null; }
        stays.push(open);
        open = null;
      }
      previous = r;
    }
    // Still inside at the end of the period: the stay has no exit time.
    if (open) {
      if (!seenIgnition) { open.secondsOn = null; open.secondsOff = null; }
      stays.push(open);
    }
  }
  return stays.sort((a, b) => a.zone.localeCompare(b.zone) || a.start.getTime() - b.start.getTime());
}

/** The inside-and-outside table: one line per stay, with the totals row the reference prints. */
export function geofenceInOutTable(
  zones: ZoneShape[],
  readings: ZoneReading[],
  opts: { lang: 'ar' | 'en'; tz: string },
): { columns: ReportColumn[]; rows: Cell[][]; totals: Cell[] } {
  const columns: ReportColumn[] = [
    { key: 'inside', ar: 'داخل المنطقة', en: 'Entered' },
    { key: 'outside', ar: 'خارج المنطقة', en: 'Left' },
    { key: 'duration', ar: 'مدة', en: 'Duration', align: 'end' },
    { key: 'distance', ar: 'مسافة', en: 'Distance', align: 'end' },
    { key: 'zone', ar: 'اسم المناطق الجغرافية', en: 'Geofence' },
    { key: 'location', ar: 'الموقع', en: 'Location' },
  ];
  const rows: Cell[][] = [];
  let totalSeconds = 0;
  let totalMetres = 0;
  for (const zone of zones) {
    for (const stay of staysInside(zone, readings)) {
      rows.push([
        stamp(stay.start, opts.tz),
        stay.end ? stamp(stay.end, opts.tz) : '—',
        duration(stay.seconds, opts.lang),
        distanceCell(stay.metres, opts.lang),
        stay.zone,
        mapCell(stay.lat, stay.lon),
      ]);
      totalSeconds += stay.seconds;
      totalMetres += stay.metres;
    }
  }
  return {
    columns,
    rows,
    totals: ['المجموع', '', duration(totalSeconds, opts.lang), distanceCell(totalMetres, opts.lang), '', ''],
  };
}

/**
 * داخل و خارج المناطق الجغرافية (الاشتعال): the same stays, split by the ignition. Each stay gives
 * two lines, one for the time the engine ran inside the zone and one for the time it stood there. A
 * stay whose readings never carried the bit prints a dash in both, because an ignition we were never
 * told about is not a stop of zero.
 */
export function geofenceIgnitionTable(
  zones: ZoneShape[],
  readings: ZoneReading[],
  opts: { lang: 'ar' | 'en'; tz: string },
): { columns: ReportColumn[]; rows: Cell[][] } {
  const columns: ReportColumn[] = [
    { key: 'state', ar: 'الاشتعال داخل المحرك ايقاف / تشغيل', en: 'Ignition on/off' },
    { key: 'zone', ar: 'اسم المناطق الجغرافية', en: 'Geofence' },
    { key: 'duration', ar: 'مدة', en: 'Duration', align: 'end' },
    { key: 'outside', ar: 'خارج المنطقة', en: 'Left' },
    { key: 'inside', ar: 'داخل المنطقة', en: 'Entered' },
    { key: 'location', ar: 'الموقع', en: 'Location' },
  ];
  const rows: Cell[][] = [];
  for (const zone of zones) {
    for (const stay of staysInside(zone, readings)) {
      const inside = stamp(stay.start, opts.tz);
      const outside = stay.end ? stamp(stay.end, opts.tz) : '—';
      const place = mapCell(stay.lat, stay.lon);
      rows.push([
        opts.lang === 'ar' ? 'تشغيل' : 'On',
        stay.zone,
        stay.secondsOn === null ? '—' : duration(stay.secondsOn, opts.lang),
        outside, inside, place,
      ]);
      rows.push([
        opts.lang === 'ar' ? 'ايقاف' : 'Off',
        stay.zone,
        stay.secondsOff === null ? '—' : duration(stay.secondsOff, opts.lang),
        outside, inside, place,
      ]);
    }
  }
  return { columns, rows };
}

/** Geofence في (مجمعة): the same stays summed per zone, with the totals row under them. */
export function geofenceGroupedTable(
  zones: ZoneShape[],
  readings: ZoneReading[],
  opts: { lang: 'ar' | 'en'; tz: string },
): { columns: ReportColumn[]; rows: Cell[][]; totals: Cell[] } {
  const columns: ReportColumn[] = [
    { key: 'zone', ar: 'اسم المناطق الجغرافية', en: 'Geofence' },
    { key: 'duration', ar: 'مدة', en: 'Duration', align: 'end' },
    { key: 'distance', ar: 'مسافة', en: 'Distance', align: 'end' },
  ];
  const rows: Cell[][] = [];
  let totalSeconds = 0;
  let totalMetres = 0;
  for (const zone of zones) {
    const stays = staysInside(zone, readings);
    if (!stays.length) continue;
    const seconds = stays.reduce((a, s) => a + s.seconds, 0);
    const metres = stays.reduce((a, s) => a + s.metres, 0);
    rows.push([zone.name, duration(seconds, opts.lang), distanceCell(metres, opts.lang)]);
    totalSeconds += seconds;
    totalMetres += metres;
  }
  return {
    columns, rows,
    totals: ['المجموع', duration(totalSeconds, opts.lang), distanceCell(totalMetres, opts.lang)],
  };
}

/**
 * عدد توقف السياج الجغرافي: a pivot rather than a list. One column per zone, a column of totals, and
 * one row per device, each cell the number of stays that device made in that zone. The column list is
 * therefore built from the zones the query returned, which is the one place in these reports where the
 * document's columns depend on the data.
 */
export function geofenceStopPivot(
  zones: ZoneShape[],
  readings: ZoneReading[],
  deviceNames: Array<{ id: string; name: string }>,
  opts: { lang: 'ar' | 'en'; tz: string; withShift?: boolean },
): { columns: ReportColumn[]; rows: Cell[][]; totals: Cell[] } {
  const named = zones.filter((z) => staysInside(z, readings).length > 0);
  const columns: ReportColumn[] = [
    { key: 'device', ar: 'جهاز', en: 'Device' },
    ...named.map((z) => ({ key: `zone:${z.name}`, ar: z.name, en: z.name, align: 'end' as const })),
    ...(opts.withShift ? [{ key: 'shift', ar: 'وقت التناوب', en: 'Shift time' }] : []),
    { key: 'total', ar: 'مجموع', en: 'Total', align: 'end' as const },
  ];
  const rows: Cell[][] = deviceNames.map((d) => {
    const counts = named.map((z) => staysInside(z, readings).filter((s) => s.vehicleId === d.id).length);
    const total = counts.reduce((a, b) => a + b, 0);
    // No shift is configured for this report yet, so the column says so rather than inventing one.
    return [d.name, ...counts.map((c) => String(c)), ...(opts.withShift ? ['—'] : []), String(total)];
  });
  // Their file closes the pivot with a مجموع row under it, summing each zone's column.
  const columnTotals = named.map((z, i) =>
    rows.reduce((a, r) => a + Number(r[i + 1] ?? 0), 0));
  const totals: Cell[] = [
    'مجموع',
    ...columnTotals.map((n) => String(n)),
    ...(opts.withShift ? [''] : []),
    String(columnTotals.reduce((a, b) => a + b, 0)),
  ];
  return { columns, rows, totals };
}

export interface SpeedRun {
  vehicleId: string;
  start: Date;
  end: Date;
  maxSpeed: number;
  avgSpeed: number;
  lat: number | null;
  lon: number | null;
}

/**
 * السرعة الزائدة / حدود جغرافية: the runs above the limit that happened inside a zone, one line each,
 * with the zone first. A run is placed by the reading it began on, which is the point the platform
 * raised it from.
 */
export function overspeedInZonesTable(
  zones: ZoneShape[],
  runs: SpeedRun[],
  devices: Array<{ id: string; name: string }>,
  opts: { lang: 'ar' | 'en'; tz: string },
): { columns: ReportColumn[]; rows: Cell[][]; totals: Cell[] } {
  const columns: ReportColumn[] = [
    { key: 'zone', ar: 'حدود جغرافية', en: 'Geofence' },
    { key: 'start', ar: 'بداية', en: 'Start' },
    { key: 'end', ar: 'النهاية', en: 'End' },
    { key: 'duration', ar: 'مدة', en: 'Duration', align: 'end' },
    { key: 'maxSpeed', ar: 'اقصى سرعة', en: 'Peak speed', align: 'end' },
    { key: 'avgSpeed', ar: 'متوسط سرعة', en: 'Average speed', align: 'end' },
    { key: 'location', ar: 'الموقع', en: 'Location' },
    { key: 'driver', ar: 'سائق', en: 'Driver' },
    { key: 'device', ar: 'جهاز', en: 'Device' },
  ];
  const name = new Map(devices.map((d) => [d.id, d.name]));
  const rows: Cell[][] = [];
  for (const zone of zones) {
    for (const r of runs) {
      if (r.lat === null || r.lon === null) continue;
      if (zone.vehicleIds.length && !zone.vehicleIds.includes(r.vehicleId)) continue;
      if (!insideZone(zone, r.lat, r.lon)) continue;
      rows.push([
        zone.name,
        stamp(r.start, opts.tz),
        stamp(r.end, opts.tz),
        duration((r.end.getTime() - r.start.getTime()) / 1000, opts.lang),
        `${Math.round(r.maxSpeed)} kph`,
        `${Math.round(r.avgSpeed)} kph`,
        mapCell(r.lat, r.lon),
        // No drivers are stored yet, so the column is here and empty rather than filled with a guess.
        '—',
        name.get(r.vehicleId) ?? '',
      ]);
    }
  }
  // Their file closes the list with a totals row: the worst peak, the average of the runs, the time.
  const totalSeconds = runs.reduce((a, r) => a + (r.end.getTime() - r.start.getTime()) / 1000, 0);
  const peak = rows.length ? Math.max(...runs.map((r) => r.maxSpeed)) : 0;
  const avg = rows.length ? runs.reduce((a, r) => a + r.avgSpeed, 0) / runs.length : 0;
  const totals: Cell[] = [
    'المجموع', '', '', duration(totalSeconds, opts.lang), `${Math.round(peak)} kph`, `${Math.round(avg)} kph`, '', '', '',
  ];
  return { columns, rows, totals };
}

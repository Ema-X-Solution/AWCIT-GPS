/**
 * The geofence reports' arithmetic, with no server in it.
 *
 * A zone is a polygon or a circle, and a stay inside one is read from the readings the device sent:
 * where a reading is inside, the time to the next reading is time spent inside, and the distance
 * between two inside readings is distance covered inside. Keeping this here rather than in the
 * service is what lets the same function draw a fixture and serve a request, so a render shows the
 * code's own numbers instead of numbers typed beside it.
 */

import { Cell, ReportColumn, clockCell, dayCell, distanceCell, duration, mapCell, mapCellLatSpace, speed, stampTimeFirst } from './report-doc';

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
  /** The speed the reading carried, for the reports that split moving from standing. */
  speedKmh?: number;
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
  return scanStays(zone, readings, true);
}

/**
 * The mirror of a stay: the stretches the vehicle spent outside the zone, between the reading that
 * took it out and the reading that brought it back. Its metres are the distance covered while it was
 * out, the same way a stay's are the distance covered while it was in.
 */
export function staysOutside(zone: ZoneShape, readings: ZoneReading[]): Stay[] {
  return scanStays(zone, readings, false);
}

/** The one scan behind both: the stretches where the inside test answers `wanted`. */
function scanStays(zone: ZoneShape, readings: ZoneReading[], wanted: boolean): Stay[] {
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
      const inside = insideZone(zone, r.lat, r.lon) === wanted;
      if (inside && !open) {
        open = { vehicleId, zone: zone.name, start: r.ts, end: null, seconds: 0, secondsOn: 0, secondsOff: 0, metres: 0, lat: r.lat, lon: r.lon };
        seenIgnition = false;
      }
      if (inside && open && previous && insideZone(zone, previous.lat, previous.lon) === wanted) {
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
    // Still in the wanted side at the end of the period: the stay has no end time.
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
        stampTimeFirst(stay.start, opts.tz),
        stay.end ? stampTimeFirst(stay.end, opts.tz) : '—',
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
 * دمج السياج الجغرافي في / خارج: the same stays as the inside-and-outside table, with the day and the
 * clock in their own columns instead of one stamp, and the device named on every line.
 *
 * A stay still open when the readings end has no exit, so both exit columns print a dash; its
 * duration is the time between its first and last reading inside the zone, which is all we know.
 * The reference prints no totals row under this sheet, so neither does this.
 */
export function geofenceMergedInOutTable(
  zones: ZoneShape[],
  readings: ZoneReading[],
  devices: Array<{ id: string; name: string }>,
  opts: { lang: 'ar' | 'en'; tz: string },
): { columns: ReportColumn[]; rows: Cell[][] } {
  const columns: ReportColumn[] = [
    { key: 'device', ar: 'جهاز', en: 'Device' },
    { key: 'inDate', ar: 'تاريخ (داخل المنطقة)', en: 'Date (inside the zone)' },
    { key: 'inTime', ar: 'وقت (داخل المنطقة)', en: 'Time (inside the zone)' },
    { key: 'outDate', ar: 'تاريخ (خارج المنطقة)', en: 'Date (outside the zone)' },
    { key: 'outTime', ar: 'وقت (خارج المنطقة)', en: 'Time (outside the zone)' },
    { key: 'zone', ar: 'اسم المناطق الجغرافية', en: 'Geofence' },
    { key: 'stop', ar: 'مدة التوقف', en: 'Stop duration', align: 'end' },
    { key: 'distance', ar: 'مسافة', en: 'Distance', align: 'end' },
    { key: 'location', ar: 'الموقع', en: 'Location' },
  ];
  const name = new Map(devices.map((d) => [d.id, d.name]));
  const rows: Cell[][] = [];
  for (const zone of zones) {
    for (const stay of staysInside(zone, readings)) {
      rows.push([
        name.get(stay.vehicleId) ?? '',
        dayCell(stay.start, opts.tz),
        clockCell(stay.start, opts.tz),
        stay.end ? dayCell(stay.end, opts.tz) : '—',
        stay.end ? clockCell(stay.end, opts.tz) : '—',
        stay.zone,
        duration(stay.seconds, opts.lang),
        distanceCell(stay.metres, opts.lang),
        mapCellLatSpace(stay.lat, stay.lon),
      ]);
    }
  }
  return { columns, rows };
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
      const inside = stampTimeFirst(stay.start, opts.tz);
      const outside = stay.end ? stampTimeFirst(stay.end, opts.tz) : '—';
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

/**
 * سياج جغرافي خارج: the stretches each vehicle spent outside a zone, one line each.
 *
 * Their file for this type is an empty report, so it pins none of the columns; the layout follows its
 * mirror داخل و خارج المناطق الجغرافية, with the device named and the two ends the other way round:
 * when it went out, when it came back in, how long it was out, how far it went while out, the zone,
 * and where it was when it left. The totals row is the family's, for the same reason.
 */
export function geofenceOutsideTable(
  zones: ZoneShape[],
  readings: ZoneReading[],
  devices: Array<{ id: string; name: string }>,
  opts: { lang: 'ar' | 'en'; tz: string },
): { columns: ReportColumn[]; rows: Cell[][]; totals: Cell[] } {
  const columns: ReportColumn[] = [
    { key: 'device', ar: 'جهاز', en: 'Device' },
    { key: 'out', ar: 'خارج المنطقة', en: 'Outside' },
    { key: 'back', ar: 'داخل المنطقة', en: 'Back inside' },
    { key: 'duration', ar: 'مدة', en: 'Duration', align: 'end' },
    { key: 'distance', ar: 'مسافة', en: 'Distance', align: 'end' },
    { key: 'zone', ar: 'اسم المناطق الجغرافية', en: 'Geofence' },
    { key: 'location', ar: 'الموقع', en: 'Location' },
  ];
  const name = new Map(devices.map((d) => [d.id, d.name]));
  const rows: Cell[][] = [];
  let totalSeconds = 0;
  let totalMetres = 0;
  for (const zone of zones) {
    for (const stay of staysOutside(zone, readings)) {
      rows.push([
        name.get(stay.vehicleId) ?? '',
        stampTimeFirst(stay.start, opts.tz),
        stay.end ? stampTimeFirst(stay.end, opts.tz) : '—',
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
    columns, rows,
    totals: ['', 'المجموع', '', duration(totalSeconds, opts.lang), distanceCell(totalMetres, opts.lang), '', ''],
  };
}

/**
 * حدود جغرافية: the zones themselves, one line each, with what the account knows about them.
 *
 * Their file for this type is an empty report, so it pins no columns either. This lists what we hold
 * for a zone rather than what happened inside it: its name, its shape, its radius when it is a
 * circle, its centre, and how many devices it was put on. A zone with no devices applies to all of
 * them, and the cell says so rather than printing a zero.
 */
export function geofenceListingTable(
  zones: ZoneShape[],
  opts: { lang: 'ar' | 'en' },
): { columns: ReportColumn[]; rows: Cell[][] } {
  const columns: ReportColumn[] = [
    { key: 'zone', ar: 'اسم المناطق الجغرافية', en: 'Geofence' },
    { key: 'shape', ar: 'الشكل', en: 'Shape' },
    { key: 'radius', ar: 'نصف القطر', en: 'Radius', align: 'end' },
    { key: 'centre', ar: 'المركز', en: 'Centre' },
    { key: 'devices', ar: 'الأجهزة', en: 'Devices', align: 'end' },
  ];
  const rows: Cell[][] = zones.map((zone) => [
    zone.name,
    zone.shape === 'circle' ? (opts.lang === 'ar' ? 'دائرة' : 'Circle') : (opts.lang === 'ar' ? 'مضلع' : 'Polygon'),
    zone.shape === 'circle' && zone.radiusM ? `${Math.round(zone.radiusM)} m` : '—',
    zone.shape === 'circle' && zone.centerLat !== null && zone.centerLon !== null
      ? mapCellLatSpace(zone.centerLat, zone.centerLon)
      : '—',
    zone.vehicleIds.length ? String(zone.vehicleIds.length) : (opts.lang === 'ar' ? 'الكل' : 'All'),
  ]);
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
        stampTimeFirst(r.start, opts.tz),
        stampTimeFirst(r.end, opts.tz),
        duration((r.end.getTime() - r.start.getTime()) / 1000, opts.lang),
        speed(r.maxSpeed),
        speed(r.avgSpeed),
        mapCellLatSpace(r.lat, r.lon),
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
    'المجموع', '', '', duration(totalSeconds, opts.lang), speed(peak), speed(avg), '', '', '',
  ];
  return { columns, rows, totals };
}

/** The calendar day an instant falls on in a zone, as YYYY-MM-DD. */
function dayIn(date: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/**
 * Geofence (المس الكل) 2: one line per zone per day, with the time the vehicle spent moving inside the
 * zone, the time it stood there, and the distance it covered. Moving and standing are read from the
 * speed on the reading the interval starts at, which is the only thing we know about that interval.
 */
export function geofenceDailyTable(
  zones: ZoneShape[],
  readings: ZoneReading[],
  devices: Array<{ id: string; name: string }>,
  opts: { lang: 'ar' | 'en'; tz: string },
): { columns: ReportColumn[]; rows: Cell[][]; totals: Cell[] } {
  const deviceName = new Map(devices.map((d) => [d.id, d.name]));
  const columns: ReportColumn[] = [
    { key: 'device', ar: 'جهاز', en: 'Device' },
    { key: 'date', ar: 'تاريخ', en: 'Date' },
    { key: 'zone', ar: 'حدود جغرافية', en: 'Geofence' },
    { key: 'moving', ar: 'مدة التحرك', en: 'Moving time', align: 'end' },
    { key: 'stopped', ar: 'مدة التوقف', en: 'Stopped time', align: 'end' },
    { key: 'distance', ar: 'مسافة', en: 'Distance', align: 'end' },
  ];
  const rows: Cell[][] = [];
  let totalMoving = 0;
  let totalStopped = 0;
  let totalMetres = 0;
  for (const zone of zones) {
    // One bucket per vehicle per day: a report over several devices must not merge their days.
    const byVehicle = new Map<string, Map<string, { moving: number; stopped: number; metres: number }>>();
    const readingsByVehicle = new Map<string, ZoneReading[]>();
    for (const r of readings) {
      if (zone.vehicleIds.length && !zone.vehicleIds.includes(r.vehicleId)) continue;
      readingsByVehicle.set(r.vehicleId, [...(readingsByVehicle.get(r.vehicleId) ?? []), r]);
    }
    for (const [vehicleId, list] of readingsByVehicle) {
      const sorted = [...list].sort((a, b) => a.ts.getTime() - b.ts.getTime());
      const perDay = new Map<string, { moving: number; stopped: number; metres: number }>();
      for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1];
        const cur = sorted[i];
        if (!insideZone(zone, prev.lat, prev.lon) || !insideZone(zone, cur.lat, cur.lon)) continue;
        const key = dayIn(prev.ts, opts.tz);
        const acc = perDay.get(key) ?? { moving: 0, stopped: 0, metres: 0 };
        const gap = (cur.ts.getTime() - prev.ts.getTime()) / 1000;
        if ((prev.speedKmh ?? 0) > 1) acc.moving += gap;
        else acc.stopped += gap;
        acc.metres += metresBetween(prev.lat, prev.lon, cur.lat, cur.lon);
        perDay.set(key, acc);
      }
      byVehicle.set(vehicleId, perDay);
    }
    for (const [vehicleId, perDay] of byVehicle) {
      for (const day of [...perDay.keys()].sort()) {
        const acc = perDay.get(day)!;
        rows.push([
          deviceName.get(vehicleId) ?? '',
          day, zone.name,
          duration(acc.moving, opts.lang), duration(acc.stopped, opts.lang), distanceCell(acc.metres, opts.lang),
        ]);
        totalMoving += acc.moving;
        totalStopped += acc.stopped;
        totalMetres += acc.metres;
      }
    }
  }
  return {
    columns, rows,
    totals: ['المجموع', '', '', duration(totalMoving, opts.lang), duration(totalStopped, opts.lang), distanceCell(totalMetres, opts.lang)],
  };
}

/**
 * Geofence (لمس كل): every stay inside every zone, with the zone the vehicle came from and the zone it
 * went to next. The chain is read per vehicle: the stay before this one is where it came from, the one
 * after is where it went, and a stay at either end of the period has a dash on that side rather than
 * an invented neighbour.
 */
export function geofenceTouchAllTable(
  zones: ZoneShape[],
  readings: ZoneReading[],
  opts: { lang: 'ar' | 'en'; tz: string },
): { columns: ReportColumn[]; rows: Cell[][] } {
  // Chronological on purpose: start zone, entered, left, arrival zone. The reference's header puts
  // خارج المنطقة before منطقة البداية, but its header is scrambled (totals label inside it, no rows),
  // so that order is not evidence of what it meant; do not "fix" this to match it.
  const columns: ReportColumn[] = [
    { key: 'fromZone', ar: 'منطقة البداية', en: 'From zone' },
    { key: 'inside', ar: 'داخل المنطقة', en: 'Entered' },
    { key: 'outside', ar: 'خارج المنطقة', en: 'Left' },
    { key: 'toZone', ar: 'منطقة الوصول', en: 'To zone' },
    { key: 'duration', ar: 'مدة', en: 'Duration', align: 'end' },
    { key: 'distance', ar: 'مسافة', en: 'Distance', align: 'end' },
  ];
  const byVehicle = new Map<string, Stay[]>();
  for (const zone of zones) {
    for (const stay of staysInside(zone, readings)) {
      byVehicle.set(stay.vehicleId, [...(byVehicle.get(stay.vehicleId) ?? []), stay]);
    }
  }
  const rows: Cell[][] = [];
  for (const list of byVehicle.values()) {
    const ordered = [...list].sort((a, b) => a.start.getTime() - b.start.getTime());
    ordered.forEach((stay, i) => {
      rows.push([
        ordered[i - 1]?.zone ?? '—',
        stampTimeFirst(stay.start, opts.tz),
        stay.end ? stampTimeFirst(stay.end, opts.tz) : '—',
        ordered[i + 1]?.zone ?? '—',
        duration(stay.seconds, opts.lang),
        distanceCell(stay.metres, opts.lang),
      ]);
    });
  }
  return { columns, rows };
}

/** A shift window, in minutes from local midnight. A window whose end is not after its start runs overnight. */
export type ShiftWindow = {
  startMinute: number;
  endMinute: number;
  /** Grace before an entry counts as late. */
  lateStartMinutes: number;
  /** Grace after the shift ends before an exit counts as late. */
  lateEndMinutes: number;
};

/**
 * Geofence (داخل و خارج المناطق الجغرافية Shift): the shift window against what the vehicle actually did
 * inside each zone. The account has no shift configured, so `shift` is null and the three deviation
 * columns print a dash: the zone, the device and the window are the report, and the deviations need a
 * window this account does not set. The columns fill in on their own once the form carries one.
 */
export function geofenceShiftTable(
  zones: ZoneShape[],
  readings: ZoneReading[],
  devices: Array<{ id: string; name: string }>,
  opts: { lang: 'ar' | 'en'; tz: string },
  shift: ShiftWindow | null,
): { columns: ReportColumn[]; rows: Cell[][]; summary: Array<{ ar: string; en: string; value: string }> } {
  // Why these three columns are dashed on every account today, so nobody later reads it as a bug or
  // fills it with a zero: the reference's own file (injaz-type-28, generated 21-12-2026) prints a
  // shift of 17:00 - 08:00 and a دخول متأخر of `00:04:51 21-12-2026`, which is four minutes into that
  // shift, not late, with both tolerances at 0. A number there would have to be invented to match it.
  const columns: ReportColumn[] = [
    { key: 'device', ar: 'جهاز', en: 'Device' },
    { key: 'zone', ar: 'اسم المناطق الجغرافية', en: 'Geofence name' },
    { key: 'shift', ar: 'وقت التناوب', en: 'Shift time' },
    { key: 'lateEntry', ar: 'دخول متأخر', en: 'Late entry' },
    { key: 'lateExit', ar: 'الخروج المتأخر', en: 'Late exit' },
    { key: 'excessExit', ar: 'خروج مفرط', en: 'Excess exit' },
  ];
  const deviceName = new Map(devices.map((d) => [d.id, d.name]));
  const rows: Cell[][] = [];
  const window = shift ? `${clock(shift.startMinute)} - ${clock(shift.endMinute)}` : '—';
  for (const zone of zones) {
    for (const device of devices) {
      if (zone.vehicleIds.length && !zone.vehicleIds.includes(device.id)) continue;
      const mine = readings
        .filter((r) => r.vehicleId === device.id && insideZone(zone, r.lat, r.lon))
        .sort((a, b) => a.ts.getTime() - b.ts.getTime());
      let lateEntry: Cell = '—';
      let lateExit: Cell = '—';
      let excessExit: Cell = '—';
      if (shift && mine.length) {
        const perDay = new Map<string, ZoneReading[]>();
        for (const r of mine) {
          const key = dayIn(r.ts, opts.tz);
          perDay.set(key, [...(perDay.get(key) ?? []), r]);
        }
        const lateEntries: string[] = [];
        const lateExits: string[] = [];
        let excess = 0;
        for (const [day, list] of perDay) {
          const first = list[0];
          const last = list[list.length - 1];
          const entryMinute = minuteOfDay(first.ts, opts.tz);
          const exitMinute = minuteOfDay(last.ts, opts.tz);
          if (entryMinute > shift.startMinute + shift.lateStartMinutes) {
            lateEntries.push(stampTimeFirst(first.ts, opts.tz));
          }
          if (exitMinute > shift.endMinute + shift.lateEndMinutes) {
            lateExits.push(stampTimeFirst(last.ts, opts.tz));
          } else if (exitMinute < shift.endMinute - shift.lateEndMinutes) {
            excess += 1;
          }
          void day;
        }
        lateEntry = lateEntries.length ? lateEntries.join(' , ') : '0';
        lateExit = lateExits.length ? lateExits.join(' , ') : '0';
        excessExit = String(excess);
      }
      rows.push([deviceName.get(device.id) ?? '', zone.name, window, lateEntry, lateExit, excessExit]);
    }
  }
  const summary = shift
    ? []
    : [{ ar: 'التناوب', en: 'Shift', value: 'لا يوجد تناوب مضبوط لهذا الحساب، لذلك لا يمكن حساب الانحرافات' }];
  return { columns, rows, summary };
}

/** `08:00` from a minute of the local day. */
function clock(minute: number): string {
  const m = ((minute % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** The minute of the local day a reading falls on, for shift-window comparisons. */
function minuteOfDay(date: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  const [h, mi] = parts.split(':').map((n) => Number(n));
  return h * 60 + mi;
}

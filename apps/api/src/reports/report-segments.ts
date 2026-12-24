/**
 * Trips and the stops between them, as the movement/stop and stop reports need them.
 *
 * A trip is what the ingest worker recorded; a stop is the gap between the end of one trip and the
 * start of the next. Both are cut at the report's own period, so a report for one day never counts a
 * stop that ran into the next one, and the last stop ends at the period's end rather than at the
 * moment the file was generated. Pure functions: the database work is next door.
 */

import { Cell, ReportColumn, distanceCell, duration, mapCell, speed, stamp } from './report-doc';

export interface TripRow {
  vehicleId: string;
  startedAt: Date;
  /** When the vehicle last moved, which is when a trip that never closed ends. */
  endedAt: Date | null;
  /** Set only when the trip is closed; a trip still running has no stop after it. */
  closedAt: Date | null;
  distanceM: number;
  maxSpeedKmh: number;
  startLat: number;
  startLon: number;
  endLat: number | null;
  endLon: number | null;
  nextStart: Date | null;
}

export interface Segment {
  vehicleId: string;
  kind: 'moving' | 'stopped';
  start: Date;
  end: Date;
  distanceM: number;
  maxSpeedKmh: number;
  /** Where the vehicle stood, for a stop; where it started, for a movement. */
  lat: number | null;
  lon: number | null;
  /** True when the stop is still open at the end of the period. */
  open: boolean;
}

const MIN_STOP_SECONDS = 60;

const clip = (d: Date, from: Date, to: Date): Date => (d < from ? from : d > to ? to : d);

/** The movement and stop segments of a period, newest first, per vehicle. */
export function segmentsFor(trips: TripRow[], from: Date, to: Date, minStopSeconds: number = MIN_STOP_SECONDS): Segment[] {
  const byVehicle = new Map<string, TripRow[]>();
  for (const t of trips) byVehicle.set(t.vehicleId, [...(byVehicle.get(t.vehicleId) ?? []), t]);

  const out: Segment[] = [];
  for (const [vehicleId, list] of byVehicle) {
    const sorted = [...list].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
    // The vehicle stood still from the start of the period until its first trip. The reference prints
    // that stop at the head of its merged sheet, so it is a segment like any other: it is measured
    // from the period's own start, and it belongs to the vehicle that later moved.
    const firstStart = clip(sorted[0].startedAt, from, to);
    if (sorted.length && firstStart.getTime() - from.getTime() >= minStopSeconds * 1000) {
      out.push({
        vehicleId, kind: 'stopped', start: from, end: firstStart,
        distanceM: 0, maxSpeedKmh: 0, lat: sorted[0].startLat, lon: sorted[0].startLon, open: false,
      });
    }
    sorted.forEach((trip, i) => {
      const movingEnd = clip(trip.endedAt ?? trip.nextStart ?? to, from, to);
      const movingStart = clip(trip.startedAt, from, to);
      if (movingEnd > movingStart) {
        out.push({
          vehicleId, kind: 'moving', start: movingStart, end: movingEnd,
          distanceM: trip.distanceM, maxSpeedKmh: trip.maxSpeedKmh,
          lat: trip.startLat, lon: trip.startLon, open: false,
        });
      }

      // A stop needs a closed trip before it: an open trip is still moving.
      if (trip.closedAt === null) return;
      const stopStart = clip(trip.endedAt ?? trip.startedAt, from, to);
      const stopEnd = clip(trip.nextStart ?? to, from, to);
      if (stopEnd.getTime() - stopStart.getTime() < minStopSeconds * 1000) return;
      out.push({
        vehicleId, kind: 'stopped', start: stopStart, end: stopEnd,
        distanceM: 0, maxSpeedKmh: 0,
        lat: trip.endLat ?? trip.startLat, lon: trip.endLon ?? trip.startLon,
        open: !trip.nextStart && i === sorted.length - 1,
      });
    });
  }
  return out.sort((a, b) => b.start.getTime() - a.start.getTime() || a.vehicleId.localeCompare(b.vehicleId));
}

export interface IdleInterval { vehicleId: string; start: Date; end: Date }

/** Seconds of engine-on standing still inside one segment, from the idle intervals that overlap it. */
export function idleSecondsIn(segment: { vehicleId: string; start: Date; end: Date }, idle: IdleInterval[]): number {
  let seconds = 0;
  for (const interval of idle) {
    if (interval.vehicleId !== segment.vehicleId) continue;
    const start = Math.max(interval.start.getTime(), segment.start.getTime());
    const end = Math.min(interval.end.getTime(), segment.end.getTime());
    if (end > start) seconds += (end - start) / 1000;
  }
  return seconds;
}

/** Moving time, stopped time, distance and the two speeds over a set of segments. */
export function totals(segments: Segment[]): { movingSeconds: number; stoppedSeconds: number; distanceM: number; maxSpeedKmh: number; avgSpeedKmh: number } {
  let movingSeconds = 0;
  let stoppedSeconds = 0;
  let distanceM = 0;
  let maxSpeedKmh = 0;
  for (const s of segments) {
    const seconds = (s.end.getTime() - s.start.getTime()) / 1000;
    if (s.kind === 'moving') {
      movingSeconds += seconds;
      distanceM += s.distanceM;
      maxSpeedKmh = Math.max(maxSpeedKmh, s.maxSpeedKmh);
    } else {
      stoppedSeconds += seconds;
    }
  }
  const avgSpeedKmh = movingSeconds > 0 ? distanceM / 1000 / (movingSeconds / 3600) : 0;
  return { movingSeconds, stoppedSeconds, distanceM, maxSpeedKmh, avgSpeedKmh };
}

/** The idle time worth printing: below a minute the engine was idling at a light, not working. */
const IDLE_SHOWN_SECONDS = 60;

/**
 * تم الدمج and التقرير المبسط: the same segments as the movement report, each sheet with its own
 * columns.
 *
 * The merged sheet names the device and carries the route length and the driver; the simplified one
 * keeps only what a glance needs. Their own files settle both column lists. A stopped segment has no
 * speed and no route length, so those cells print a dash rather than an empty gap, and the driver
 * column is a dash everywhere because we have nobody to name.
 */
export function movementMergedTable(
  segments: Segment[],
  idle: IdleInterval[],
  opts: { devices: Array<{ id: string; name: string }>; tz: string; lang: 'ar' | 'en'; simple: boolean },
): { columns: ReportColumn[]; rows: Cell[][] } {
  const columns: ReportColumn[] = opts.simple
    ? [
        { key: 'status', ar: 'الحالة', en: 'Status' },
        { key: 'start', ar: 'بداية', en: 'Start' },
        { key: 'end', ar: 'النهاية', en: 'End' },
        { key: 'duration', ar: 'مدة', en: 'Duration' },
        { key: 'maxSpeed', ar: 'اقصى سرعة', en: 'Max speed', align: 'end' },
        { key: 'location', ar: 'موقع التوقف', en: 'Stop location' },
        { key: 'driver', ar: 'سائق', en: 'Driver' },
      ]
    : [
        { key: 'device', ar: 'جهاز', en: 'Device' },
        { key: 'status', ar: 'الحالة', en: 'Status' },
        { key: 'start', ar: 'بداية', en: 'Start' },
        { key: 'end', ar: 'النهاية', en: 'End' },
        { key: 'duration', ar: 'مدة', en: 'Duration' },
        { key: 'location', ar: 'موقع التوقف', en: 'Stop location' },
        { key: 'idle', ar: 'المحرك خامل', en: 'Engine idle' },
        { key: 'driver', ar: 'سائق', en: 'Driver' },
        { key: 'distance', ar: 'طول الطريق', en: 'Route length', align: 'end' },
        { key: 'maxSpeed', ar: 'اقصى سرعة', en: 'Max speed', align: 'end' },
        { key: 'avgSpeed', ar: 'متوسط السرعة', en: 'Average speed', align: 'end' },
      ];
  const name = new Map(opts.devices.map((d) => [d.id, d.name]));
  const rows: Cell[][] = segments.map((seg) => {
    const seconds = (seg.end.getTime() - seg.start.getTime()) / 1000;
    const idleSeconds = idleSecondsIn(seg, idle);
    const moving = seg.kind === 'moving';
    const avg = moving && seconds > 0 ? (seg.distanceM / 1000) / (seconds / 3600) : null;
    const status = moving ? (opts.lang === 'ar' ? 'تحرك' : 'Moving') : (opts.lang === 'ar' ? 'توقف' : 'Stopped');
    if (opts.simple) {
      return [
        status,
        stamp(seg.start, opts.tz),
        stamp(seg.end, opts.tz),
        duration(seconds, opts.lang),
        moving ? speed(seg.maxSpeedKmh) : '—',
        mapCell(seg.lat, seg.lon),
        '—',
      ];
    }
    return [
      name.get(seg.vehicleId) ?? '',
      status,
      stamp(seg.start, opts.tz),
      stamp(seg.end, opts.tz),
      duration(seconds, opts.lang),
      mapCell(seg.lat, seg.lon),
      idleSeconds >= IDLE_SHOWN_SECONDS ? duration(idleSeconds, opts.lang) : duration(0, opts.lang),
      '—',
      moving ? distanceCell(seg.distanceM, opts.lang) : '—',
      moving ? speed(seg.maxSpeedKmh) : '—',
      avg !== null ? speed(avg) : '—',
    ];
  });
  return { columns, rows };
}

/**
 * The movement and stop table, in the two shapes their sheets use: the full list with a status column,
 * and the stops alone without one.
 *
 * The vehicle's name heads nothing in the reference's columns, but a report over more than one vehicle
 * would be unreadable without it, so it becomes the first column when more than one is asked for.
 */
export function movementTable(
  shown: Segment[],
  idle: IdleInterval[],
  opts: { devices: Array<{ id: string; name: string }>; tz: string; lang: 'ar' | 'en'; stopsOnly: boolean; withDevice: boolean },
): { columns: ReportColumn[]; rows: Cell[][] } {
  const columns: ReportColumn[] = opts.stopsOnly
    ? [
        { key: 'start', ar: 'بداية', en: 'Start' },
        { key: 'end', ar: 'النهاية', en: 'End' },
        { key: 'duration', ar: 'مدة', en: 'Duration' },
        { key: 'idle', ar: 'المحرك خامل', en: 'Engine idle' },
        { key: 'location', ar: 'موقع التوقف', en: 'Stop location' },
      ]
    : [
        { key: 'status', ar: 'الحالة', en: 'Status' },
        { key: 'start', ar: 'بداية', en: 'Start' },
        { key: 'end', ar: 'النهاية', en: 'End' },
        { key: 'duration', ar: 'مدة', en: 'Duration' },
        { key: 'idle', ar: 'المحرك خامل', en: 'Engine idle' },
        { key: 'location', ar: 'موقع التوقف', en: 'Stop location' },
        { key: 'maxSpeed', ar: 'أقصى سرعة', en: 'Max speed', align: 'end' },
        { key: 'avgSpeed', ar: 'متوسط السرعة', en: 'Average speed', align: 'end' },
      ];
  const name = new Map(opts.devices.map((d) => [d.id, d.name]));
  const rows: Cell[][] = shown.map((seg) => {
    const seconds = (seg.end.getTime() - seg.start.getTime()) / 1000;
    const idleSeconds = idleSecondsIn(seg, idle);
    const speedKmh = seg.kind === 'moving' && seconds > 0 ? (seg.distanceM / 1000) / (seconds / 3600) : 0;
    const common: Cell[] = [
      stamp(seg.start, opts.tz),
      stamp(seg.end, opts.tz),
      duration(seconds, opts.lang),
      idleSeconds >= IDLE_SHOWN_SECONDS ? duration(idleSeconds, opts.lang) : duration(0, opts.lang),
      mapCell(seg.lat, seg.lon),
    ];
    // A stopped row ends at the location: the speed columns belong to a movement, so the row is short
    // and its last cell covers them. That is the reference's own shape, without its ragged edges:
    // every row here is as long as it has something to say.
    const row: Cell[] = opts.stopsOnly
      ? common
      : [
          seg.kind === 'moving' ? (opts.lang === 'ar' ? 'تحرك' : 'Moving') : (opts.lang === 'ar' ? 'توقف' : 'Stopped'),
          ...common,
          ...(seg.kind === 'moving' ? [speed(seg.maxSpeedKmh), speed(speedKmh)] : []),
        ];
    return opts.withDevice ? [name.get(seg.vehicleId) ?? '', ...row] : row;
  });
  if (opts.withDevice) columns.unshift({ key: 'device', ar: 'جهاز', en: 'Device' });
  return { columns, rows };
}

/**
 * الحركة و التوقف / حدود جغرافية: the merged list with the fuel column and the location at the end,
 * and الحركة و التوقف / السائقين: the same segments with the device named and only the route length
 * and the fuel beside them.
 *
 * Their own files settle both column lists. Neither has a driver to name, and nothing in our storage
 * carries fuel used, so those cells print a dash: an empty column that says why is better than a
 * zero that reads as a measurement.
 */
export function movementVariantTable(
  shown: Segment[],
  idle: IdleInterval[],
  opts: { devices: Array<{ id: string; name: string }>; tz: string; lang: 'ar' | 'en'; variant: 'geofence' | 'drivers' },
): { columns: ReportColumn[]; rows: Cell[][] } {
  const name = new Map(opts.devices.map((d) => [d.id, d.name]));
  const status = (seg: Segment) => (seg.kind === 'moving' ? (opts.lang === 'ar' ? 'تحرك' : 'Moving') : (opts.lang === 'ar' ? 'توقف' : 'Stopped'));
  const common = (seg: Segment): Cell[] => {
    const seconds = (seg.end.getTime() - seg.start.getTime()) / 1000;
    return [status(seg), stamp(seg.start, opts.tz), stamp(seg.end, opts.tz), duration(seconds, opts.lang)];
  };
  if (opts.variant === 'drivers') {
    const columns: ReportColumn[] = [
      { key: 'device', ar: 'جهاز', en: 'Device' },
      { key: 'status', ar: 'الحالة', en: 'Status' },
      { key: 'start', ar: 'بداية', en: 'Start' },
      { key: 'end', ar: 'النهاية', en: 'End' },
      { key: 'duration', ar: 'مدة', en: 'Duration' },
      { key: 'location', ar: 'موقع التوقف', en: 'Stop location' },
      { key: 'distance', ar: 'طول الطريق', en: 'Route length', align: 'end' },
      { key: 'fuel', ar: 'استهلاك الوقود', en: 'Fuel used', align: 'end' },
    ];
    const rows: Cell[][] = shown.map((seg) => [
      name.get(seg.vehicleId) ?? '',
      ...common(seg),
      mapCell(seg.lat, seg.lon),
      seg.kind === 'moving' ? distanceCell(seg.distanceM, opts.lang) : '—',
      '—',
    ]);
    return { columns, rows };
  }
  const columns: ReportColumn[] = [
    { key: 'status', ar: 'الحالة', en: 'Status' },
    { key: 'start', ar: 'بداية', en: 'Start' },
    { key: 'end', ar: 'النهاية', en: 'End' },
    { key: 'duration', ar: 'مدة', en: 'Duration' },
    { key: 'idle', ar: 'المحرك خامل', en: 'Engine idle' },
    { key: 'driver', ar: 'سائق', en: 'Driver' },
    { key: 'distance', ar: 'طول الطريق', en: 'Route length', align: 'end' },
    { key: 'maxSpeed', ar: 'اقصى سرعة', en: 'Max speed', align: 'end' },
    { key: 'avgSpeed', ar: 'متوسط السرعة', en: 'Average speed', align: 'end' },
    { key: 'fuel', ar: 'استهلاك الوقود', en: 'Fuel used', align: 'end' },
    { key: 'location', ar: 'موقع التوقف', en: 'Stop location' },
  ];
  const rows: Cell[][] = shown.map((seg) => {
    const seconds = (seg.end.getTime() - seg.start.getTime()) / 1000;
    const idleSeconds = idleSecondsIn(seg, idle);
    const moving = seg.kind === 'moving';
    const avg = moving && seconds > 0 ? (seg.distanceM / 1000) / (seconds / 3600) : null;
    return [
      ...common(seg),
      idleSeconds >= IDLE_SHOWN_SECONDS ? duration(idleSeconds, opts.lang) : duration(0, opts.lang),
      '—',
      moving ? distanceCell(seg.distanceM, opts.lang) : '—',
      moving ? speed(seg.maxSpeedKmh) : '—',
      avg !== null ? speed(avg) : '—',
      '—',
      mapCell(seg.lat, seg.lon),
    ];
  });
  return { columns, rows };
}

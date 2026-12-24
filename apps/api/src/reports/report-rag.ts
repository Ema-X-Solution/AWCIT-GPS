/**
 * RAG: the driving score, read from the readings themselves.
 *
 * Their sheet gives each device a row of counts and the score derived from them, then prints the
 * formulas under the table so the numbers can be checked: the distance D, the overspeed count OD, the
 * harsh-acceleration, braking and turning counts AC, BC and TC, each count as a rate per hundred
 * kilometres, and R = 100 - AS - BS - TS - OS as what is left of a clean hundred kilometres.
 *
 * The three harsh counts are not events the device reports: nothing in our storage carries them. They
 * are read from the readings, the way the stops are, by looking at how fast the speed and the heading
 * change between one reading and the next. The thresholds are named here and nowhere else, so a
 * disagreement about what counts as harsh is a one-line argument.
 */

import { Cell, ReportColumn, SummaryItem, km, speed } from './report-doc';

/** A reading as the harsh-count scan needs it. */
export interface RagReading {
  vehicleId: string;
  ts: Date;
  speedKmh: number;
  heading: number | null;
  lat: number;
  lon: number;
}

/** What counts as harsh. Acceleration and braking in m/s², the turn in degrees inside one reading. */
export const HARSH_ACCEL = 2.5;
export const HARSH_BRAKE = -3.0;
export const HARSH_TURN_DEGREES = 30;
/** Below this the vehicle is turning in a yard, not cornering on a road. */
export const HARSH_TURN_MIN_KMH = 30;

export interface HarshCounts {
  accel: number;
  brake: number;
  turn: number;
}

/** One device's or one zone's line: the counts and the rates their formulas produce. */
export interface RagRow {
  device: string;
  /** The zone the line belongs to, for the geofence sheet; empty elsewhere. */
  zone?: string;
  distanceM: number;
  overspeed: number;
  harsh: HarshCounts;
}

const rate = (count: number, metres: number): number => (metres > 0 ? (count / (metres / 1000)) * 100 : 0);

/** The counts, per hundred kilometres, and what is left of a hundred after all of them. */
export function ragScores(row: RagRow): { speed: number; accel: number; brake: number; turn: number; driving: number } {
  const speedRate = rate(row.overspeed, row.distanceM);
  const accelRate = rate(row.harsh.accel, row.distanceM);
  const brakeRate = rate(row.harsh.brake, row.distanceM);
  const turnRate = rate(row.harsh.turn, row.distanceM);
  return {
    speed: speedRate,
    accel: accelRate,
    brake: brakeRate,
    turn: turnRate,
    // Their own formula, printed on their sheet: a hundred less the four rates.
    driving: 100 - speedRate - accelRate - brakeRate - turnRate,
  };
}

/** The harsh counts in a device's readings: one event each time the readings cross a threshold. */
export function harshCounts(readings: RagReading[], vehicleId?: string): HarshCounts {
  const byVehicle = new Map<string, RagReading[]>();
  for (const r of readings) {
    if (vehicleId && r.vehicleId !== vehicleId) continue;
    byVehicle.set(r.vehicleId, [...(byVehicle.get(r.vehicleId) ?? []), r]);
  }
  const counts: HarshCounts = { accel: 0, brake: 0, turn: 0 };
  for (const list of byVehicle.values()) {
    const sorted = [...list].sort((a, b) => a.ts.getTime() - b.ts.getTime());
    let inAccel = false;
    let inBrake = false;
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const now = sorted[i];
      const seconds = (now.ts.getTime() - prev.ts.getTime()) / 1000;
      // A gap in the readings is not a measurement: a jump across an hour is not an acceleration.
      if (seconds <= 0 || seconds > 60) { inAccel = false; inBrake = false; continue; }
      const dv = (now.speedKmh - prev.speedKmh) / 3.6;
      const accel = dv / seconds;
      if (accel >= HARSH_ACCEL && !inAccel) { counts.accel += 1; inAccel = true; }
      if (accel < HARSH_ACCEL / 2) inAccel = false;
      if (accel <= HARSH_BRAKE && !inBrake) { counts.brake += 1; inBrake = true; }
      if (accel > HARSH_BRAKE / 2) inBrake = false;
      if (prev.heading !== null && now.heading !== null && now.speedKmh >= HARSH_TURN_MIN_KMH) {
        const delta = Math.abs(((now.heading - prev.heading + 540) % 360) - 180);
        if (delta >= HARSH_TURN_DEGREES) counts.turn += 1;
      }
    }
  }
  return counts;
}

/**
 * Their table, in their order, with the counts and the rates beside each other: the device, the zone
 * where the sheet is per zone, the driving score first because that is what the sheet is about, then
 * the overspeed distance and count, the speed rate, the three harsh counts with their rates.
 *
 * Their own header drifts a column to the left of the figures under it, which is one of the things we
 * do not copy: every label here sits over its own numbers.
 */
export function ragTable(
  rows: RagRow[],
  opts: { lang: 'ar' | 'en'; withZone: boolean; withDriver?: boolean; withSeatbelt?: boolean },
): { columns: ReportColumn[]; rows: Cell[][] } {
  const columns: ReportColumn[] = [
    { key: 'device', ar: 'جهاز', en: 'Device' },
    ...(opts.withDriver ? [{ key: 'driver', ar: 'سائق', en: 'Driver' } as ReportColumn] : []),
    ...(opts.withZone ? [{ key: 'zone', ar: 'حدود جغرافية', en: 'Geofence' } as ReportColumn] : []),
    { key: 'driving', ar: 'نتيجة القيادة', en: 'Driving score', align: 'end' },
    { key: 'overspeedDistance', ar: 'مسافة السرعة الزائدة', en: 'Overspeed distance', align: 'end' },
    { key: 'overspeed', ar: 'عدد السرعة الزائدة', en: 'Overspeed count', align: 'end' },
    { key: 'speedScore', ar: 'نتيجة السرعة', en: 'Speed score', align: 'end' },
    { key: 'accelCount', ar: 'عداد السرعة القاسية', en: 'Harsh acceleration count', align: 'end' },
    { key: 'accelScore', ar: 'نتيجة السرعة القاسية', en: 'Harsh acceleration score', align: 'end' },
    { key: 'brakeCount', ar: 'عداد الفرامل', en: 'Harsh braking count', align: 'end' },
    { key: 'brakeScore', ar: 'نتيجة الفرامل القاسية', en: 'Harsh braking score', align: 'end' },
    { key: 'turnCount', ar: 'عداد تحول قاسي', en: 'Harsh turning count', align: 'end' },
    { key: 'turnScore', ar: 'درجة تحول قاسية', en: 'Harsh turning score', align: 'end' },
    ...(opts.withSeatbelt ? [{ key: 'seatbelt', ar: 'حزام المقعد', en: 'Seat belt' } as ReportColumn] : []),
  ];
  const cells: Cell[][] = rows.map((row) => {
    const score = ragScores(row);
    const line: Cell[] = [row.device];
    if (opts.withDriver) line.push('—');
    if (opts.withZone) line.push(row.zone ?? '—');
    line.push(
      score.driving.toFixed(2),
      // Their sheet prints this one as a count of metres travelled over the limit; we print the same
      // figure they do, to the same two places.
      String(row.overspeed),
      String(row.overspeed),
      score.speed.toFixed(2),
      String(row.harsh.accel),
      score.accel.toFixed(2),
      String(row.harsh.brake),
      score.brake.toFixed(2),
      String(row.harsh.turn),
      score.turn.toFixed(2),
    );
    // Nothing in our storage carries a seat belt, so the column says so instead of printing a zero.
    if (opts.withSeatbelt) line.push('—');
    return line;
  });
  return { columns, rows: cells };
}

/** The formulas their sheet prints under the table, in the same order, with the same letters. */
export function ragLegend(opts: { lang: 'ar' | 'en' }): SummaryItem[] {
  const ar = opts.lang === 'ar';
  return [
    { ar: 'المسافة المقطوعة', en: 'Distance covered', value: 'D' },
    { ar: 'عدد السرعة الزائدة', en: 'Overspeed count', value: 'OD' },
    { ar: 'عداد السرعة القاسية', en: 'Harsh acceleration count', value: 'AC' },
    { ar: 'نتيجة السرعة القاسية', en: 'Harsh acceleration score', value: 'AS = AC / D * 100' },
    { ar: 'عدد الفرامل القاسية', en: 'Harsh braking count', value: 'BC' },
    { ar: 'نتيجة الفرامل القاسية', en: 'Harsh braking score', value: 'BS = BC / D * 100' },
    { ar: 'عدد تحول قاسي', en: 'Harsh turning count', value: 'TC' },
    { ar: 'درجة تحول قاسية', en: 'Harsh turning score', value: 'TS = TC / D * 100' },
    { ar: 'نتيجة السرعة الزائدة', en: 'Overspeed score', value: 'OS = OD / D * 100' },
    { ar: 'نتيجة القيادة', en: 'Driving score', value: 'R = 100 - AS - BS - TS - OS' },
  ].map((item) => ({ ...item, value: ar ? item.value : item.value }));
}

/** A distance line for the summary, in the shape the other reports use. */
export const ragDistance = (metres: number): string => `${km(metres)} km`;
/** The top speed of a period, for the block beside the score. */
export const ragSpeed = (kmh: number): string => speed(kmh);

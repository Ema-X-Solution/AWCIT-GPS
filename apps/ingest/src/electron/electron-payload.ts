import { AttributeValue, NormalizedPosition, readPowerState } from '@awcit/core';

/**
 * One position as Electron AVL receives it.
 *
 * The shape is the one the provider guide fixes (Electron AVL Provider API v1.1, §4): eight required
 * fields and a long list of optional sensors. Two rules shape everything below.
 *
 * The first is that a field we do not have is left out, never sent as 0. The guide says it in §4.2 -
 * "Use null, or omit the field, when a sensor did not report. Do not send 0 as a stand-in for no
 * data" - and it is the difference between a truck that is idle and a truck whose fuel sensor we
 * cannot read. A value we cannot trust is treated the same way as a value we do not have: it is not
 * reported at all.
 *
 * The second is that this file is the only place the two vocabularies meet. Our attributes are
 * millivolts and metres (the units our own storage and dashboard use); theirs are volts and
 * kilometres. Converting here, once, is what keeps a factor of 1000 from leaking into the queue, the
 * client or the tests.
 */

/** The guide's only event code: a periodic position report. */
export const ELECTRON_EVENT_CODE_PERIODIC = 2;

/**
 * How old a position may be when it is sent.
 *
 * §4.1: an event_time "not older than 24 h". The number lives here because the queue, the backfill
 * command and the worker all have to agree on it: a row older than this is not retried, it is expired.
 */
export const ELECTRON_MAX_EVENT_AGE_MS = 24 * 60 * 60 * 1000;

/** How far ahead of our clock the guide accepts an event_time. */
export const ELECTRON_FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/** The guide's own ranges, used to decide what is a measurement and what is a decoding accident. */
const RANGES = {
  lat: [-90, 90],
  lon: [-180, 180],
  speed: [0, 350],
  heading: [0, 360],
  sats: [0, 64],
  fixStatus: [0, 5],
  voltage: [0, 60],
  internalVoltage: [0, 12],
  fuelPct: [0, 100],
  signalDbm: [-140, 0],
} as const;

export interface ElectronEvent {
  device_id: string;
  mobile_id: string;
  unit_id: string;
  event_code: number;
  event_time: number;
  lat: number;
  lon: number;
  speed: number;
  heading?: number;
  alt?: number;
  fix_status?: number;
  sats_used?: number;
  ignition?: 0 | 1;
  external_power?: boolean;
  voltage?: number;
  internal_voltage?: number;
  fuel_level_pct?: number;
  odometer_km?: number;
  signal_strength_dbm?: number;
}

/** What the mapper refuses, and why - the reason is kept on the queue row for the operator. */
export type ElectronRejectReason = 'bad-identifier' | 'bad-unit' | 'bad-coordinates' | 'bad-time';

export class ElectronPayloadError extends Error {
  constructor(
    readonly reason: ElectronRejectReason,
    message: string,
  ) {
    super(message);
    this.name = 'ElectronPayloadError';
  }
}

/**
 * A position as the queue hands it over.
 *
 * The same record the rest of the ingest works with, except for altitude: our storage keeps it
 * nullable, and `NormalizedPosition` flattens an absent altitude to 0 at the adapter. For this
 * integration 0 means "at sea level", not "did not report", so the distinction is kept here and the
 * field is left out of the event when it is null.
 */
export type ElectronPosition = Omit<NormalizedPosition, 'altitude'> & { altitude: number | null };

export interface ElectronSource {
  /** The device identifier Electron routes on: our IMEI, as text. */
  imei: string;
  /** Electron's own identifier for this vehicle, from `electron_forwarding`. */
  unitId: string;
  position: ElectronPosition;
}

/** The guide's identifier rule: letters, digits, `_` and `-`, at most 64 characters. */
const IDENTIFIER = /^[A-Za-z0-9_-]{1,64}$/;

const finite = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const within = (value: number | undefined, [min, max]: readonly [number, number]): number | undefined =>
  value === undefined || value < min || value > max ? undefined : value;

const round = (value: number, places: number): number => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

/** An attribute as a number, when it is one. A string or a boolean is not a measurement. */
const attr = (attributes: Record<string, AttributeValue>, key: string): number | undefined =>
  finite(attributes[key]);

/**
 * Builds one Electron event from a position.
 *
 * Throws `ElectronPayloadError` for the four things that make an event unsendable whatever we do: an
 * identifier Electron's own rule refuses, a unit id that is not text, coordinates outside WGS84, and
 * a position without a usable time. Everything else is either sent or left out.
 */
export function toElectronEvent(source: ElectronSource): ElectronEvent {
  const { imei, unitId, position } = source;
  if (typeof imei !== 'string' || !IDENTIFIER.test(imei)) {
    throw new ElectronPayloadError('bad-identifier', `device identifier ${JSON.stringify(imei)} is not acceptable to Electron`);
  }
  if (typeof unitId !== 'string' || unitId.trim() === '') {
    throw new ElectronPayloadError('bad-unit', `vehicle has no Electron unit id`);
  }
  const { latitude, longitude, speedKmh, timestamp, attributes } = position;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new ElectronPayloadError('bad-coordinates', 'position has no usable coordinates');
  }
  if (within(latitude, RANGES.lat) === undefined || within(longitude, RANGES.lon) === undefined) {
    throw new ElectronPayloadError(
      'bad-coordinates',
      `position ${latitude},${longitude} is outside WGS84`,
    );
  }
  const millis = timestamp instanceof Date ? timestamp.getTime() : NaN;
  if (!Number.isFinite(millis)) {
    throw new ElectronPayloadError('bad-time', 'position has no usable time');
  }

  // The eight required fields. Speed is clamped rather than dropped: it is required, and a device
  // that reports 400 km/h has a decoding fault, not a missing sensor - sending the guide's ceiling
  // keeps the event valid, and the value is wrong by a known amount instead of absent.
  const event: ElectronEvent = {
    device_id: imei,
    mobile_id: imei,
    unit_id: unitId.trim(),
    event_code: ELECTRON_EVENT_CODE_PERIODIC,
    // Seconds, UTC: the guide takes epoch seconds and also accepts milliseconds. We send seconds, the
    // unit its own example uses, and floor so a position never appears to be from the future.
    event_time: Math.floor(millis / 1000),
    lat: round(latitude, 7),
    lon: round(longitude, 7),
    speed: round(Math.min(Math.max(speedKmh, RANGES.speed[0]), RANGES.speed[1]), 1),
  };

  // The optional fields, each one only when it is a value inside the guide's range.
  const heading = within(finite(position.heading), RANGES.heading);
  if (heading !== undefined) event.heading = round(heading, 1);

  const alt = finite(position.altitude ?? undefined);
  if (alt !== undefined) event.alt = round(alt, 1);

  // `gpsValid` is our own flag and it is always present, so this is a real report either way: 1 is a
  // valid fix, and 0 says the device had none, which is not the same as "we do not know".
  event.fix_status = position.gpsValid ? 1 : 0;

  const sats = within(finite(position.satellites ?? undefined), RANGES.sats);
  if (sats !== undefined) event.sats_used = Math.round(sats);

  const ignition = attributes.ignition;
  if (typeof ignition === 'boolean') event.ignition = ignition ? 1 : 0;
  else if (ignition === 0 || ignition === 1) event.ignition = ignition;

  // The power source is read with the same rule the dashboard uses (5 V splits a supply from the
  // back-up cell), so the partner and our own screen never disagree about whether the engine circuit
  // is live. A device that does not report the external voltage leaves this out entirely.
  const power = readPowerState(attributes);
  if (power.source === 'vehicle') event.external_power = true;
  else if (power.source === 'battery') event.external_power = false;

  const voltage = within(attr(attributes, 'externalVoltageMv'), [0, RANGES.voltage[1] * 1000] as const);
  if (voltage !== undefined) event.voltage = round(voltage / 1000, 3);

  const internal = within(attr(attributes, 'batteryVoltageMv'), [0, RANGES.internalVoltage[1] * 1000] as const);
  if (internal !== undefined) event.internal_voltage = round(internal / 1000, 3);

  const fuel = within(attr(attributes, 'fuelLevelPct'), RANGES.fuelPct);
  if (fuel !== undefined) event.fuel_level_pct = round(fuel, 1);

  // Both odometer names are read: `totalOdometerM` is the Teltonika IO element, `odometerM` is the
  // standard attribute the Traccar forward path writes. The Teltonika one wins when both are there,
  // because it is the device's own total.
  const odometerM = attr(attributes, 'totalOdometerM') ?? attr(attributes, 'odometerM');
  if (odometerM !== undefined && odometerM >= 0) event.odometer_km = round(odometerM / 1000, 3);

  // dBm is negative by definition. A positive number is a different unit (a percentage, or CSQ) and
  // sending it as dBm would be a wrong reading rather than a missing one, so it is left out.
  const dbm = within(attr(attributes, 'gsmSignal'), RANGES.signalDbm);
  if (dbm !== undefined) event.signal_strength_dbm = Math.round(dbm);

  return event;
}

/**
 * Whether an event is still inside the window Electron accepts.
 *
 * Kept out of the mapper because it is a property of the moment of sending, not of the record: the
 * same position is sendable now and rejected in a day, and the mapper must stay a pure function of
 * what it was given.
 */
export function isElectronSendableTime(ts: Date, now: Date): boolean {
  const age = now.getTime() - ts.getTime();
  return age <= ELECTRON_MAX_EVENT_AGE_MS && age >= -ELECTRON_FUTURE_TOLERANCE_MS;
}

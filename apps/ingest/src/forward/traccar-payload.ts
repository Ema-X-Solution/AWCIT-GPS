import {
  AttributeValue,
  NormalizedPosition,
  boundedRawAttributes,
  isDeviceIdentifier,
  positionFingerprintV2,
  reportedBoolean,
  reportedNumber,
  reportedString,
  resolveFix,
  V2_IDENTITY_ATTRIBUTES_KEY,
} from '@awcit/core';

/**
 * One position as Traccar sends it.
 *
 * Shape observed from Traccar 6.18.1 with `forward.type=json`: a single POST per record whose body
 * wraps the position and the device it belongs to. Speed is in knots, `course` is the heading in
 * degrees, and the device's Teltonika IO elements arrive already normalised (`power` and `battery`
 * in volts, `sat` for satellites) next to the raw ones (`io113`).
 */
export interface TraccarPositionJson {
  id?: number;
  deviceId?: number;
  protocol?: string;
  deviceTime?: string;
  fixTime?: string;
  serverTime?: string;
  valid?: boolean;
  latitude?: number;
  longitude?: number;
  altitude?: number;
  speed?: number;
  course?: number;
  attributes?: Record<string, unknown>;
  /**
   * The raw attribute blob when it could not be parsed. Set only by the table reader; the record
   * builder refuses such a row with `bad-attributes` rather than storing it with its content missing.
   */
  rawAttributes?: string;
  address?: string | null;
  accuracy?: number;
  network?: unknown;
  geofenceIds?: number[] | null;
}

export interface TraccarDeviceJson {
  id?: number;
  uniqueId?: string;
  name?: string;
  status?: string;
}

export interface TraccarForwardBody {
  position?: TraccarPositionJson;
  device?: TraccarDeviceJson;
}

/** Why a forwarded record was not stored. Reported back to the caller and counted in the tests. */
export type ForwardRejectReason =
  | 'unknown-shape'
  | 'invalid-identifier'
  | 'missing-time'
  | 'bad-attributes'
  | 'bad-coordinates'
  | 'bad-speed'
  /**
   * A frame the device sent back, not a fix it took. Never stored as a position on any path; a frame
   * that carries an answer text is stored as that answer instead (see `toForwardReply`).
   */
  | 'command-reply';

export interface ForwardRecord {
  /**
   * The device's identifier as Traccar names it (`uniqueId`). Text, not necessarily an IMEI, and never
   * parsed as a number: a serial keeps its letters and a leading zero is part of the value.
   */
  identifier: string;
  /** Identity of the record's content, see `fingerprint()`. */
  fingerprint: string;
  /** Traccar's stored position id. 0 on the forward path (the row does not exist yet), set on replay. */
  traccarPositionId: bigint | null;
  /** Traccar's device id. Never used as our key: it changes when Traccar is reinstalled. */
  traccarDeviceId: number | null;
  /**
   * The protocol Traccar says decoded this record, lowercased, when it says. Compared against the
   * protocol the device was registered as (see protocol-check.ts). Absent is a missing fact, not a
   * mismatch: some payload shapes do not carry it, and a position is still a position.
   */
  reportedProtocol?: string;
  /**
   * The per-device secret the record presented (`deviceAuth` attribute), when it presented one.
   * Checked against the device's stored hash only when REQUIRE_DEVICE_AUTH is set, and never
   * stored in the position's attributes. See docs/DEVICE-AUTH.md.
   */
  deviceAuth?: string;
  deviceTime?: Date;
  /** When Traccar stored the row. Absent on a record forwarded before Traccar saved it. */
  serverTime?: Date;
  position: NormalizedPosition;
}

export interface ParsedForward {
  records: ForwardRecord[];
  /** Refused items, with the payload itself so the caller can dead-letter it instead of dropping it silently. */
  rejected: Array<{ reason: ForwardRejectReason; detail: string; payload: unknown }>;
  /** What devices answered, kept apart from the positions: a reply has no coordinates and is not one. */
  replies: ForwardReply[];
}

/**
 * One answer a device gave after a command.
 *
 * Traccar decodes a Teltonika codec 12 frame into a position whose `result` attribute is the text the
 * device sent back. That record carries the last known fix as well, so it looks like a position; it
 * is the answer to a command, and it is read here instead of being stored as another fix.
 */
export interface ForwardReply {
  identifier: string;
  /** The per-device secret the reply presented, if any; stripped from the stored attributes. */
  deviceAuth?: string;
  text: string;
  attributes: Record<string, unknown>;
  receivedAt: Date;
  traccarDeviceId: number | null;
}

/**
 * The reply in a forwarded record, or null when the record is a position.
 *
 * A record carrying a text `result` is the answer to a command, whether or not Traccar attached a fix
 * to it: a codec 12 frame has no coordinates of its own, and Traccar fills in the last one the device
 * reported. Reading it as a position would store a fix the device never sent, and leave the answer
 * unread - which is exactly what happened in production on 2026-12-23.
 */
export function toForwardReply(
  position: TraccarPositionJson,
  device: TraccarDeviceJson | undefined,
  uniqueId?: string,
): ForwardReply | null {
  const identifier = (device?.uniqueId ?? uniqueId ?? '').trim();
  if (!isDeviceIdentifier(identifier)) return null;
  const rawAttributes = (position.attributes ?? {}) as Record<string, unknown>;
  const text = typeof rawAttributes.result === 'string' ? rawAttributes.result.trim() : '';
  if (text === '') return null;
  // The presented secret is a credential, not reply content: it is carried apart for the auth
  // check and removed from the attributes that get stored.
  const { deviceAuth, ...attributes } = rawAttributes;
  const at = iso(position.serverTime) ?? iso(position.fixTime) ?? iso(position.deviceTime);
  const deviceId = (position as { deviceId?: unknown }).deviceId;
  return {
    identifier,
    deviceAuth: typeof deviceAuth === 'string' && deviceAuth !== '' ? deviceAuth : undefined,
    text,
    attributes,
    receivedAt: at ? new Date(at) : new Date(),
    traccarDeviceId: num(deviceId) ?? null,
  };
}

/**
 * Whether a forwarded record is a frame the device sent back rather than a fix it took.
 *
 * Two shapes reach us, both decoded by Traccar from a Teltonika codec 12 frame:
 *
 * 1. An answer with text. Traccar puts it in `result`, and `toForwardReply` reads it as the reply it is.
 * 2. An answer with no text: the truck weight sensor's axle line (`UUUUww...SSS`), which Traccar turns
 *    into `axle1..8` and `loadTruck` instead of a `result`. It carries the codec 12 type marker and no
 *    satellite count, because a real Teltonika AVL record always carries `sat` (the codec 8 header has
 *    the field unconditionally) while a serial frame only inherits the last fix.
 *
 * `type` alone is NOT a signal: fourteen other protocols Traccar decodes set `type` on their real
 * positions (GT06, Ruptela, Suntech, GL200 among them), so it is only read together with the axle keys
 * that no position carries.
 */
export function isCommandReplyFrame(position: TraccarPositionJson): boolean {
  const attributes = (position.attributes ?? {}) as Record<string, unknown>;
  if (typeof attributes.result === 'string' && attributes.result.trim() !== '') return true;
  return attributes.type !== undefined && attributes.axle1 !== undefined;
}

/** What one forwarded row turned out to be: a fix, the device's answer, or a row we cannot read. */
export type ForwardReading =
  | { kind: 'record'; record: ForwardRecord }
  | { kind: 'reply'; reply: ForwardReply }
  | { kind: 'rejected'; reason: ForwardRejectReason; detail: string };

/**
 * The same value with the characters PostgreSQL cannot hold replaced: NUL, and half of a surrogate pair.
 * A tracker that reads its own memory wrong sends them inside a text attribute, and one such row failed
 * the write for every record beside it, was answered 503, and came back on each retry.
 */
function storable<T>(value: T): T {
  if (typeof value === 'string') return value.replace(/[\0\p{Surrogate}]/gu, '\ufffd') as T;
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map(storable) as T;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [storable(key), storable(item)])) as T;
}

/**
 * Reads one forwarded row once, for every path that stores what Traccar forwards.
 *
 * The live endpoint and the replay job used to classify rows on their own, and the replay job had no
 * reply check at all: a device answer Traccar had already stored was replayed into `positions` as a
 * fix (production, 2026-12-23 and 2026-12-24: fourteen rows). One classifier, used by both, is what
 * keeps a path from growing its own rule again.
 */
export function readForwardRow(
  rawPosition: TraccarPositionJson,
  rawDevice?: TraccarDeviceJson,
  uniqueId?: string,
): ForwardReading {
  const position = storable(rawPosition);
  const device = storable(rawDevice);
  const reply = toForwardReply(position, device, uniqueId);
  if (reply) return { kind: 'reply', reply };
  const record = toForwardRecord(position, device, uniqueId);
  if (typeof record === 'string') {
    return { kind: 'rejected', reason: record, detail: (device?.uniqueId ?? uniqueId ?? 'no identifier') };
  }
  return { kind: 'record', record };
}

/** Knots to km/h. Traccar reports speed in knots whatever the protocol. */
const KNOTS_TO_KMH = 1.852;

/** The protocol Traccar says it used, lowercased, or null when the record does not say. */
const reportedProtocolOf = (position: TraccarPositionJson): string | null =>
  typeof position.protocol === 'string' && position.protocol.trim() !== '' ? position.protocol.trim().toLowerCase() : null;

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);

const iso = (v: unknown): string | null => {
  if (typeof v !== 'string' || v === '') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/**
 * Reads one forwarded position into our record shape.
 *
 * `uniqueId` may be passed for the replay path, where Traccar's position list carries a device id
 * and the IMEI has to be looked up separately.
 */
export function toForwardRecord(
  position: TraccarPositionJson,
  device: TraccarDeviceJson | undefined,
  uniqueId?: string,
): ForwardRecord | ForwardRejectReason {
  const identifier = (device?.uniqueId ?? uniqueId ?? '').trim();
  // Any identifier a device answers to, not only a 15-digit IMEI: a gateway tracker registered under
  // a serial has to be readable here, and a value that is not an identifier at all is refused rather
  // than hashed into a device's identity.
  if (!isDeviceIdentifier(identifier)) return 'invalid-identifier';
  // A frame the device sent back is not a fix, whichever path handed it over. Refused here as well as
  // in `readForwardRow`, so a caller that reaches for this converter directly still cannot store one.
  if (isCommandReplyFrame(position)) return 'command-reply';

  const fixTime = iso(position.fixTime);
  const deviceTime = iso(position.deviceTime) ?? fixTime;
  if (!fixTime || !deviceTime) return 'missing-time';

  const latitude = num(position.latitude);
  const longitude = num(position.longitude);
  if (latitude === undefined || longitude === undefined) return 'bad-coordinates';
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return 'bad-coordinates';
  // 0/0 is what a tracker sends when it has no fix at all, not a place on the map: it is the same
  // "no reading" as a latitude of 999, and it must not be stored as a position either.
  if (latitude === 0 && longitude === 0) return 'bad-coordinates';

  const speedKnots = num(position.speed) ?? 0;
  if (speedKnots < 0 || speedKnots > 1000) return 'bad-speed';

  // An attributes blob that is present but not an object is a row we could not read, not a row with
  // no attributes: storing it as a clean record would lose the ignition, supply and satellite data
  // silently. The row is refused with its reason instead, and the reason is written down.
  if (position.rawAttributes !== undefined) return 'bad-attributes';
  if (position.attributes !== undefined && (position.attributes === null || typeof position.attributes !== 'object')) {
    return 'bad-attributes';
  }
  const raw = position.attributes ?? {};
  // A protocol that does not report a satellite count forwards no `sat` at all. That is an unknown,
  // not a zero: reading it as zero threw away every record from such a protocol.
  const satellites = num(raw.sat) ?? null;
  // A missing `valid` is not a claim either way. It used to be read as `true`, which hid the case
  // where Traccar forwards neither flag nor count.
  const valid = bool(position.valid);
  // The same rule the device socket applies, from packages/core: a zero count is no fix, an unknown
  // count is not a zero, (0, 0) is never a position, and speed is only kept for a usable fix.
  const fix = resolveFix({ latitude, longitude, speedKmh: speedKnots * KNOTS_TO_KMH, satellites, valid });

  // The five values both ingest paths derive from the same device bytes. They are the record's
  // identity (see IDENTITY_ATTRIBUTES in @awcit/core), and they are computed from the same source keys
  // as they always were. Freezing that here is deliberate: the identity is in the primary key of
  // `positions`, so a value that starts arriving from a new source key must be able to appear on the
  // card without changing which row an already-stored record is.
  const identity: Record<string, AttributeValue> = {};
  const ignition = reportedBoolean(raw.ignition);
  if (ignition !== undefined) identity.ignition = ignition;
  const power = reportedNumber(raw.power);
  // Traccar reports the vehicle supply and the back-up cell in volts; our own decode stores mV.
  if (power !== undefined) identity.externalVoltageMv = Math.round(power * 1000);
  const battery = reportedNumber(raw.battery);
  if (battery !== undefined) identity.batteryVoltageMv = Math.round(battery * 1000);
  const teltonikaLevel = reportedNumber(raw.io113);
  if (teltonikaLevel !== undefined) identity.batteryLevelPct = teltonikaLevel;

  // Everything a dashboard, a report or a maintenance rule reads. A key that is present is a value
  // even when it is zero; a key that is absent stays absent.
  // The identity inputs are recorded on the row under a reserved key, so the stored fingerprint can
  // always be rebuilt from the row itself. It is not an attribute of the device: it is written here,
  // and nothing that arrives from a device can set or change it.
  const attributes: Record<string, AttributeValue> = { ...identity, [V2_IDENTITY_ATTRIBUTES_KEY]: JSON.stringify(identity) };
  const motion = reportedBoolean(raw.motion);
  if (motion !== undefined) attributes.movement = motion;
  const gsm = reportedNumber(raw.rssi);
  if (gsm !== undefined) attributes.gsmSignal = gsm;
  // Teltonika reports the battery percentage as an IO element; every other family reports Traccar's
  // own `batteryLevel`. Reading only the first is why a GT06, Ruptela or Suntech device used to arrive
  // with no battery at all. io113 stays first so a Teltonika device reads exactly as it did.
  const standardLevel = reportedNumber(raw.batteryLevel);
  if (standardLevel !== undefined) attributes.batteryLevelPct = teltonikaLevel ?? standardLevel;
  const odometer = reportedNumber(raw.odometer);
  if (odometer !== undefined) attributes.odometerM = odometer;
  const fuelLevel = reportedNumber(raw.fuelLevel);
  if (fuelLevel !== undefined) attributes.fuelLevelPct = fuelLevel;
  const fuel = reportedNumber(raw.fuel);
  if (fuel !== undefined) attributes.fuelLitres = fuel;
  const driverId = reportedString(raw.driverUniqueId);
  if (driverId !== undefined) attributes.driverId = driverId;
  const vin = reportedString(raw.vin);
  if (vin !== undefined) attributes.vin = vin;

  // The socket decoder stores every Teltonika IO element twice: under its readable name and as the raw
  // `io_<id>`. The dashboard's card and the api's CARD_IO read the raw keys for the power-source line
  // and the odometer row (`io_67`, `io_113`, `io_16`, `io_199`, `io_21`, `io_239`), so a Teltonika
  // record that arrives through Traccar has to carry them too - otherwise the same vehicle shows less
  // after the move while every value is still stored under a name nobody reads.
  //
  // Traccar normalizes those elements into its own keys, so they are written back here from the values
  // we already read, and only for a record Traccar says it decoded as Teltonika: another family's
  // `battery` is its own internal cell, not IO 67, and adding keys to its map would change a card that
  // has nothing to do with this.
  if ((reportedProtocolOf(position) ?? '') === 'teltonika') {
    if (ignition !== undefined) attributes.io_239 = ignition ? 1 : 0;
    if (power !== undefined) attributes.io_66 = Math.round(power * 1000);
    if (battery !== undefined) attributes.io_67 = Math.round(battery * 1000);
    if (teltonikaLevel !== undefined) attributes.io_113 = teltonikaLevel;
    if (odometer !== undefined) {
      attributes.io_16 = odometer;
      // The history screen and the distance reports read `totalOdometerM`, which is what the socket
      // decoder calls IO 16. Same value, same key, so a trip's odometer does not fall back to GPS
      // distance after the move.
      attributes.totalOdometerM = odometer;
    }
    if (motion !== undefined) attributes.io_240 = motion ? 1 : 0;
    if (gsm !== undefined) attributes.io_21 = gsm;
  }

  // The rest, under bounds: a family we onboard later is mapped from data we already hold, and one
  // pathological packet cannot turn a position row into a megabyte.
  const consumed = [
    'sat', 'ignition', 'motion', 'power', 'battery', 'io113', 'batteryLevel', 'rssi',
    'odometer', 'fuelLevel', 'fuel', 'driverUniqueId', 'vin',
    // A presented device secret is a credential: consumed here, never stored as an attribute.
    'deviceAuth',
  ];
  const extra = boundedRawAttributes(raw, consumed);
  Object.assign(attributes, extra.values);

  const traccarId = num(position.id);

  return {
    identifier,
    deviceTime: new Date(deviceTime),
    // One identity for both ingest paths, defined in packages/core so the socket and the forwarder
    // cannot drift apart.
    // The v2 identity hashes the same speed the row stores, and only the attributes both paths agree
    // on, so the socket and the forwarder key one record the same way.
    fingerprint: positionFingerprintV2({
      imei: identifier,
      deviceTime: new Date(deviceTime),
      fixTime: new Date(fixTime),
      latitude,
      longitude,
      speedKmh: fix.speedKmh,
      gpsValid: fix.gpsValid,
      // The identity projection, not the stored map: see the block above.
      attributes: identity,
    }),
    // 0 means Traccar had not stored the row yet when it forwarded it.
    traccarPositionId: traccarId !== undefined && traccarId > 0 ? BigInt(traccarId) : null,
    traccarDeviceId: num(position.deviceId) ?? device?.id ?? null,
    reportedProtocol: reportedProtocolOf(position) ?? undefined,
    deviceAuth: typeof raw.deviceAuth === 'string' && raw.deviceAuth !== '' ? raw.deviceAuth : undefined,
    serverTime: position.serverTime ? new Date(position.serverTime) : undefined,
    position: {
      timestamp: new Date(fixTime),
      latitude,
      longitude,
      altitude: num(position.altitude) ?? 0,
      heading: Math.round(num(position.course) ?? 0) % 360,
      satellites: fix.satellites,
      speedKmh: fix.speedKmh,
      gpsValid: fix.gpsValid,
      attributes,
    },
  };
}

/**
 * Reads a forward request body: one position, an array of positions, or Traccar's `{position, device}`
 * wrapper. The forwarder sends one record per request; the array form is what a batch uploader or a
 * replay run uses to hand over many at once.
 */
export function parseForwardBody(body: unknown): ParsedForward {
  const out: ParsedForward = { records: [], rejected: [], replies: [] };
  const items = Array.isArray(body) ? body : [body];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) {
      out.rejected.push({ reason: 'unknown-shape', detail: 'not an object', payload: item });
      continue;
    }
    const wrapped = item as TraccarForwardBody;
    const position = wrapped.position ?? (item as TraccarPositionJson);
    if (typeof position !== 'object' || position === null) {
      out.rejected.push({ reason: 'unknown-shape', detail: 'no position', payload: item });
      continue;
    }
    // The reply is read first: a record that answered a command has no coordinates of its own, and
    // would otherwise be refused here as a bad position - or, worse, stored as one.
    const reading = readForwardRow(position, wrapped.device);
    if (reading.kind === 'reply') out.replies.push(reading.reply);
    else if (reading.kind === 'rejected') out.rejected.push({ reason: reading.reason, detail: reading.detail, payload: item });
    else out.records.push(reading.record);
  }
  return out;
}

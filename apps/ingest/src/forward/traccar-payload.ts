import { AttributeValue, NormalizedPosition, isDeviceIdentifier, positionFingerprintV2, resolveFix } from '@awcit/core';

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
  | 'bad-speed';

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
  deviceTime?: Date;
  /** When Traccar stored the row. Absent on a record forwarded before Traccar saved it. */
  serverTime?: Date;
  position: NormalizedPosition;
}

export interface ParsedForward {
  records: ForwardRecord[];
  rejected: Array<{ reason: ForwardRejectReason; detail: string }>;
}

/** Knots to km/h. Traccar reports speed in knots whatever the protocol. */
const KNOTS_TO_KMH = 1.852;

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

  const fixTime = iso(position.fixTime);
  const deviceTime = iso(position.deviceTime) ?? fixTime;
  if (!fixTime || !deviceTime) return 'missing-time';

  const latitude = num(position.latitude);
  const longitude = num(position.longitude);
  if (latitude === undefined || longitude === undefined) return 'bad-coordinates';
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return 'bad-coordinates';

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

  const attributes: Record<string, AttributeValue> = {};
  const ignition = bool(raw.ignition);
  if (ignition !== undefined) attributes.ignition = ignition;
  const motion = bool(raw.motion);
  if (motion !== undefined) attributes.movement = motion;
  const power = num(raw.power);
  // Traccar reports the vehicle supply and the back-up cell in volts; our own decode stores mV.
  if (power !== undefined) attributes.externalVoltageMv = Math.round(power * 1000);
  const battery = num(raw.battery);
  if (battery !== undefined) attributes.batteryVoltageMv = Math.round(battery * 1000);
  const level = num(raw.io113);
  if (level !== undefined) attributes.batteryLevelPct = level;
  const gsm = num(raw.rssi);
  if (gsm !== undefined) attributes.gsmSignal = gsm;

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
      attributes,
    }),
    // 0 means Traccar had not stored the row yet when it forwarded it.
    traccarPositionId: traccarId !== undefined && traccarId > 0 ? BigInt(traccarId) : null,
    traccarDeviceId: num(position.deviceId) ?? device?.id ?? null,
    reportedProtocol:
      typeof position.protocol === 'string' && position.protocol.trim() !== ''
        ? position.protocol.trim().toLowerCase()
        : undefined,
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
  const out: ParsedForward = { records: [], rejected: [] };
  const items = Array.isArray(body) ? body : [body];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) {
      out.rejected.push({ reason: 'unknown-shape', detail: 'not an object' });
      continue;
    }
    const wrapped = item as TraccarForwardBody;
    const position = wrapped.position ?? (item as TraccarPositionJson);
    if (typeof position !== 'object' || position === null) {
      out.rejected.push({ reason: 'unknown-shape', detail: 'no position' });
      continue;
    }
    const result = toForwardRecord(position, wrapped.device);
    if (typeof result === 'string') {
      out.rejected.push({ reason: result, detail: wrapped.device?.uniqueId ?? 'no identifier' });
    } else {
      out.records.push(result);
    }
  }
  return out;
}

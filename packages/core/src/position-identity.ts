import { createHash } from 'node:crypto';
import { AttributeValue } from './position';

/**
 * The identity of one device record.
 *
 * It is the content of the record, not the moment it arrived: a device that resends its buffer, a
 * forwarder that retries a failed POST and a replay of Traccar's stored copy all describe the same
 * record and must land as one row. Two records a device sends inside the same millisecond describe
 * two moments and must land as two rows, which is why the timestamp alone cannot be the key.
 *
 * Every ingest path computes it the same way, and the primary key of `positions` includes it.
 */
export interface PositionIdentity {
  imei: string;
  /** When the device says the record happened. */
  deviceTime: Date;
  /** When the fix was taken; equals deviceTime for protocols that send one time. */
  fixTime: Date;
  latitude: number;
  longitude: number;
  /** Device speed in km/h. */
  speedKmh: number;
  attributes?: Record<string, AttributeValue>;
}

/**
 * Attributes in a stable order with stable number formatting, so the same record hashed twice gives
 * one value. Numbers are rounded to six decimals so float noise cannot split one record in two.
 */
export function canonicalAttributes(attributes: Record<string, AttributeValue> | undefined): string {
  if (!attributes) return '';
  const entries = Object.entries(attributes)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => [key, typeof value === 'number' ? value.toFixed(6) : value] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return entries.map(([key, value]) => `${key}=${String(value)}`).join(',');
}

/**
 * The attributes both ingest paths derive from the same device bytes, and therefore the only ones an
 * identity may hash.
 *
 * The two paths do not describe one record the same way. The device socket keeps every IO element
 * under its raw id (`io_239`) next to the readable name, and adds `eventIoId`. The Traccar forward
 * keeps only the readable names, and adds `gsmSignal`, which it takes from a field of its own decoder
 * (`rssi`) that the socket never sees. Hashing every attribute therefore splits one record into two
 * identities, which is the duplicate the v2 identity exists to stop.
 *
 * This list is the intersection: each name is produced by both paths, from the same IO element, in the
 * same unit. Everything else (a raw `io_*` key, `eventIoId`, `gsmSignal`, a sensor only one decoder
 * translates) stays in the stored attributes for analysis and stays out of the identity.
 *
 * A record that differs only outside this list is the same record: same device, same instant, same
 * position, same speed, and every IO value both paths agree on. A record that differs in any field
 * inside it is a different record, and so is one that differs in position, speed or time.
 */
export const IDENTITY_ATTRIBUTES = [
  'batteryLevelPct',
  'batteryVoltageMv',
  'externalVoltageMv',
  'ignition',
  'movement',
] as const;

/**
 * The identity-relevant part of an attribute map, in the same canonical form as `canonicalAttributes`.
 *
 * Only the keys in `IDENTITY_ATTRIBUTES` are read. A key that is absent on both paths stays absent;
 * a key that is absent on one path only no longer changes the identity.
 */
export function identityAttributes(attributes: Record<string, AttributeValue> | undefined): string {
  if (!attributes) return '';
  const kept: Record<string, AttributeValue> = {};
  for (const key of IDENTITY_ATTRIBUTES) {
    const value = attributes[key];
    if (value !== null && value !== undefined) kept[key] = value;
  }
  return canonicalAttributes(kept);
}

/**
 * Version prefix of the content identity the ingest writes today.
 *
 * The prefix is part of the stored value, so a row says which rule produced its identity without a
 * second column, and a v1 row is never mistaken for a v2 one. Rows written before v2 keep their bare
 * hex value and are still recognised: see `previousPositionFingerprint` and the legacy duplicate
 * check in the writer.
 */
export const FINGERPRINT_V2_PREFIX = 'v2:';

/**
 * The content identity, v2: one value for one record whichever path delivered it.
 *
 * Same inputs as v1 (device, both times, position, speed) with one difference that matters: it hashes
 * `identityAttributes`, not every attribute. The device time is part of it, so a record resent with a
 * different device time is a different record rather than a silent overwrite.
 */
export function positionFingerprintV2(identity: PositionIdentity): string {
  const canonical = [
    identity.imei,
    identity.deviceTime.toISOString(),
    identity.fixTime.toISOString(),
    identity.latitude.toFixed(7),
    identity.longitude.toFixed(7),
    identity.speedKmh.toFixed(3),
    identityAttributes(identity.attributes),
  ].join('|');
  return `${FINGERPRINT_V2_PREFIX}${createHash('sha256').update(canonical).digest('hex')}`;
}

export function isV2Fingerprint(fingerprint: string | null | undefined): boolean {
  return typeof fingerprint === 'string' && fingerprint.startsWith(FINGERPRINT_V2_PREFIX);
}

/** The hex body of a v2 identity, or null when the value is not one. */
export function v2FingerprintHash(fingerprint: string | null | undefined): string | null {
  if (!isV2Fingerprint(fingerprint)) return null;
  const hash = (fingerprint as string).slice(FINGERPRINT_V2_PREFIX.length);
  return /^[0-9a-f]{64}$/.test(hash) ? hash : null;
}

/** sha256 over the record's content, as hex. Read compatibility: v1 rows are still recognised. */
export function positionFingerprint(identity: PositionIdentity): string {
  // Codec 8E stores coordinates in units of 1e-7 degrees.
  return hashPosition(identity, 7);
}

/** Read compatibility only. Also check stored coordinates before treating this as a match. */
export function previousPositionFingerprint(identity: PositionIdentity): string {
  return hashPosition(identity, 6);
}

function hashPosition(identity: PositionIdentity, digits: 6 | 7): string {
  const canonical = [
    identity.imei,
    identity.deviceTime.toISOString(),
    identity.fixTime.toISOString(),
    identity.latitude.toFixed(digits),
    identity.longitude.toFixed(digits),
    identity.speedKmh.toFixed(3),
    canonicalAttributes(identity.attributes),
  ].join('|');
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * A historical identity whose time source is not proven.
 *
 * A row written before the identity recorded both times may only carry a fix time, and its device time
 * may be unknowable. Rather than invent one, the row keeps the hash it would have had under the
 * assumed time, under a versioned prefix that says the assumption is not evidence. The prefix is part
 * of the stored value, so a reader can never mistake it for a verified identity, and the hash inside
 * it is the same value a verified row would carry.
 *
 * Only the restore pass creates one, and only for rows that already exist. No write path may produce
 * one, and nothing may fall back to it when a write fails.
 */
export const UNVERIFIED_IDENTITY_PREFIX = 'unverified:v1:';

/** Wrap a hash as an unverified identity. Idempotent. */
export function unverifiedFingerprint(hash: string): string {
  return hash.startsWith(UNVERIFIED_IDENTITY_PREFIX) ? hash : `${UNVERIFIED_IDENTITY_PREFIX}${hash}`;
}

export function isUnverifiedFingerprint(fingerprint: string | null | undefined): boolean {
  return typeof fingerprint === 'string' && fingerprint.startsWith(UNVERIFIED_IDENTITY_PREFIX);
}

/**
 * The hash inside an unverified identity, or null when the value is not one.
 *
 * The body is what an arriving record can be compared against: if a record's own verified hash equals
 * it, that record is the same identity the unverified row assumed, which is the only evidence that
 * turns an assumption into a proof.
 */
export function unverifiedIdentityHash(fingerprint: string | null | undefined): string | null {
  const body = unverifiedIdentityBody(fingerprint);
  if (body === null) return null;
  const hash = isV2Fingerprint(body) ? body.slice(FINGERPRINT_V2_PREFIX.length) : body;
  return /^[0-9a-f]{64}$/.test(hash) ? hash : null;
}

/**
 * The identity an unverified row assumed, as the full body: a bare v1 hash, or `v2:` and a hash.
 *
 * The body is what an arriving record is compared against, version included: a row that assumed a v1
 * identity and a record that now arrives as v2 are only the same record if the rule that produced
 * each says so, which is a question for the writer, not for a string compare on the hash alone.
 */
export function unverifiedIdentityBody(fingerprint: string | null | undefined): string | null {
  if (!isUnverifiedFingerprint(fingerprint)) return null;
  return (fingerprint as string).slice(UNVERIFIED_IDENTITY_PREFIX.length);
}

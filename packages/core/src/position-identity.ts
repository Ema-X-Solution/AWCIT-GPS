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

/** sha256 over the record's content, as hex. */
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
  if (!isUnverifiedFingerprint(fingerprint)) return null;
  const hash = (fingerprint as string).slice(UNVERIFIED_IDENTITY_PREFIX.length);
  return /^[0-9a-f]{64}$/.test(hash) ? hash : null;
}

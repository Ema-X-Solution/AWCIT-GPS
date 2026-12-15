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

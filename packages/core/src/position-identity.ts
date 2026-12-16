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
  /**
   * Whether the record has a usable fix. Part of the identity because the rule that decides it is the
   * same on both paths, and because two records at one instant with the same zero speed but different
   * fixes (no satellites against nine) are different records: one has a position and one does not.
   */
  gpsValid?: boolean;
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
 * `movement` was in this list and is not any more. Measured against Traccar 6.18.1 on a Codec 8E packet
 * with no IO elements at all: Traccar stores `"motion": true` from its own motion detection, so the
 * forward path reported a value the device never sent and the socket path did not, and one record became
 * two rows again. A field a server can synthesise is not evidence of what the device said.
 *
 * A record that differs only outside this list is the same record: same device, same instant, same
 * position, same speed, and every IO value both paths agree on. A record that differs in any field
 * inside it is a different record, and so is one that differs in position, speed or time.
 *
 * Presence is part of the value. A key one path reports and the other does not is a difference, not an
 * absence to skip: `ignition=true` and no `ignition` at all hash differently. That is deliberate, and
 * it is the safe direction. Both decoders derive these five keys from the same IO elements, so they
 * agree on presence whenever the device sent the element. If they ever disagree, the record is stored
 * twice, which is visible and repairable; treating the missing key as equal would instead merge two
 * records and lose one without a trace.
 *
 * What the identity does not cover, and where it lives instead: `eventIoId` and the raw `io_*` keys
 * are diagnostics only the device socket can see, because Traccar forwards neither. Two records that
 * agree on device, times, position, speed and these five values are one record even if their event ids
 * differ. Nothing is lost when that happens: the socket writes every packet's bytes to `raw_packets`
 * before any record is stored (apps/ingest/src/processing/frame-handler.service.ts), so the event id
 * and the raw IO of a record that was treated as a duplicate are still on file, and the row that is
 * kept carries the richer of the two attribute maps.
 */
/**
 * The reserved key that records which attribute map the stored fingerprint was computed from.
 *
 * The row has to carry its own identity inputs. Without them, rebuilding a row's key means reading the
 * stored attribute map and hoping the identity keys are the ones the writer hashed - and for a battery
 * level that can arrive from two sources (a Teltonika IO element, or Traccar's own `batteryLevel`),
 * that hope is wrong: the value is stored but was not part of the identity.
 *
 * The key is written by this system and read by this system. A device cannot set it: the payload
 * builder derives every attribute from named source keys, and a device-supplied key of this name can
 * only ever land inside the bounded raw bag as `raw.<key>`. On a re-send it is not rewritten, because
 * a record that already has one is the same record.
 */
export const V2_IDENTITY_ATTRIBUTES_KEY = 'v2IdentityAttributes';

export const IDENTITY_ATTRIBUTES = [
  'batteryLevelPct',
  'batteryVoltageMv',
  'externalVoltageMv',
  'ignition',
] as const;

/**
 * The identity-relevant part of an attribute map, in the same canonical form as `canonicalAttributes`.
 *
 * Only the keys in `IDENTITY_ATTRIBUTES` are read. An absent key is not the same as a key with a
 * value: absence is a state of its own and hashes differently, which is what keeps two different
 * records apart when one of them simply did not report the value.
 */
/**
 * The identity inputs of a stored row.
 *
 * A row written after this change carries them under the reserved key, and those are the exact values
 * its fingerprint was computed from. A row written before it does not, so the identity keys are read
 * from the flat map - which is what those rows were hashed with, because the split did not exist yet.
 */
export function storedIdentityAttributes(
  attributes: Record<string, AttributeValue> | undefined,
): Record<string, AttributeValue> {
  if (!attributes) return {};
  // Stored as the canonical string the identity itself hashes: a scalar in the attribute map, and the
  // exact text the fingerprint was computed from.
  const recorded = attributes[V2_IDENTITY_ATTRIBUTES_KEY];
  if (typeof recorded === 'string' && recorded.startsWith('{')) {
    try {
      return JSON.parse(recorded) as Record<string, AttributeValue>;
    } catch {
      // A malformed record falls through to the flat map rather than throwing inside a rebuild.
    }
  }
  const kept: Record<string, AttributeValue> = {};
  for (const key of IDENTITY_ATTRIBUTES) {
    const value = attributes[key];
    if (value !== null && value !== undefined) kept[key] = value;
  }
  return kept;
}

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
    identity.gpsValid === false ? 'invalid' : 'valid',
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

/**
 * The attribute map a v1 hash was built from.
 *
 * A v1 identity hashed every attribute, so a row's hash describes its content at the moment it was
 * written. Enrichment adds keys a row lacked, which would leave the stored hash describing a map the
 * row no longer holds, and then the row can neither prove itself nor be told from a different record.
 * So the first enrichment keeps the original map under this key, and the reconstruction reads it.
 *
 * The key is outside `IDENTITY_ATTRIBUTES`, so it never enters a v2 identity, and the stored hash is
 * never rewritten: what the row says about itself stays true.
 */
export const PRESERVED_ATTRIBUTES_KEY = 'v1Attributes';

/** The attribute map a v1 hash was built from: the preserved copy when there is one. */
export function v1AttributeMap(
  attributes: Record<string, AttributeValue> | null | undefined,
): Record<string, AttributeValue> {
  const map = (attributes ?? {}) as Record<string, AttributeValue>;
  const preserved = map[PRESERVED_ATTRIBUTES_KEY];
  if (preserved && typeof preserved === 'object' && !Array.isArray(preserved)) {
    return preserved as Record<string, AttributeValue>;
  }
  // The reserved keys are ours, not the device's: a v1 hash was built before either of them existed,
  // so neither may leak into a v1 rebuild and make an old row unrecognisable to itself.
  if (V2_IDENTITY_ATTRIBUTES_KEY in map) {
    const withoutReserved: Record<string, AttributeValue> = { ...map };
    delete withoutReserved[V2_IDENTITY_ATTRIBUTES_KEY];
    return withoutReserved;
  }
  return map;
}

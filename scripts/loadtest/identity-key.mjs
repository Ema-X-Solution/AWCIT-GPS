// One way to key a record, for every leg of the load-test comparison.
//
// The three legs (what the device sent, what Traccar holds, what we stored) must be keyed by the same
// rule, or the comparison reports a version difference as a missing record. Two things made that
// happen: the legs hashed with v1 while the writer stores v2, and the fix (gpsValid) was supplied by
// the stored leg only. Both are handled here, and a test runs this module directly.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { positionFingerprintV2, storedIdentityAttributes, unverifiedIdentityBody } = require('../../packages/core/dist/index.js');

/**
 * The content key of one record.
 *
 * `fixKnown` is a property of the RUN, not of a record: either every leg can supply the fix, or none
 * of them passes it. Mixing the two inside one run would key the same record two ways.
 */
export function contentKey(record, { fixKnown = true } = {}) {
  return positionFingerprintV2({
    imei: record.imei,
    deviceTime: new Date(record.deviceTime),
    fixTime: new Date(record.fixTime),
    latitude: Number(record.latitude),
    longitude: Number(record.longitude),
    speedKmh: (fixKnown && record.gpsValid === false) ? 0 : Number(record.speedKmh),
    gpsValid: fixKnown ? record.gpsValid : undefined,
    attributes: record.attributes ?? {},
  });
}

/**
 * The key of a stored row, rebuilt from the row itself.
 *
 * A v1 row holds a v1 hash; rebuilding its identity with the current rule puts it on the same key as
 * a v2 row of the same record, which is what makes mixed historical data comparable.
 */
export function rowKey(row, { imei, fixKnown = true } = {}) {
  return contentKey({
    imei,
    deviceTime: row.deviceTime,
    fixTime: row.ts,
    latitude: row.lat,
    longitude: row.lon,
    speedKmh: row.speedKmh,
    gpsValid: row.gpsValid === true || row.gpsValid === 't',
    // The identity inputs the row recorded, not every attribute it stores: a row carries more than its
    // fingerprint hashed (a standard battery level next to a Teltonika IO element, the bounded raw bag),
    // and hashing those too would report a content mismatch on a record that is perfectly correct.
    attributes: storedIdentityAttributes(
      typeof row.attributes === 'string' ? JSON.parse(row.attributes || '{}') : (row.attributes ?? {}),
    ),
  }, { fixKnown });
}

/**
 * The identity an unverified row carries, with its version prefix kept.
 *
 * `unverifiedIdentityHash` strips everything down to the bare digest, which can never equal the
 * `v2:<digest>` key the other legs use, so a row that matched only through its unverified identity was
 * counted as matched by nothing at all.
 */
export function unverifiedKey(fingerprint) {
  return unverifiedIdentityBody(fingerprint);
}

/** The fix a device log line reports, or undefined when the line does not carry one. */
export function fixOfLine(row) {
  const sats = typeof row.sats === 'number' ? row.sats : typeof row.sat === 'number' ? row.sat : undefined;
  // The same two rules the forward path applies: a position the device marked invalid has no fix, and
  // neither does one that reports zero satellites, whatever the validity flag says. Reading the flag
  // first let `valid: true` with `sat: 0` compare as a fix, which the writer stores as no fix.
  if (row.valid === false) return false;
  if (sats === 0) return false;
  if (row.valid === true) return true;
  if (sats !== undefined) return sats > 0;
  return undefined;
}

/** The fix a Traccar position reports, by the same rule the forward path applies. */
export function fixOfTraccarPosition(p) {
  // The same rule the forward path applies: valid = false is final, a reported count of zero is no fix,
  // an absent count is unknown, and the (0, 0) placeholder is never a position.
  if (p.valid === false) return false;
  const sat = p.attributes && typeof p.attributes.sat === 'number' ? p.attributes.sat : undefined;
  if (sat !== undefined) return sat > 0 && !(p.latitude === 0 && p.longitude === 0);
  return !(p.latitude === 0 && p.longitude === 0);
}

// Permanent regression tests for the two ways the load-test comparison mis-keyed records.
//
// One: the legs hashed with v1 while the writer stores v2, and only the stored leg carried the fix, so
// a matching record could be reported as missing and extra at the same time. Two: an unverified row's
// identity was stripped to its bare digest, which could never equal the `v2:<digest>` key the other
// legs use, so it matched nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { contentKey, rowKey, unverifiedKey, fixOfLine, fixOfTraccarPosition } from '../identity-key.mjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { positionFingerprintV2 } = require('../../../packages/core/dist/index.js');

const RECORD = {
  imei: '860000000000123',
  deviceTime: new Date('2026-12-15T10:00:00.250Z'),
  fixTime: new Date('2026-12-15T10:00:00.250Z'),
  latitude: 24.7139022,
  longitude: 46.6756658,
  speedKmh: 60,
  gpsValid: true,
  attributes: { ignition: true, externalVoltageMv: 12400 },
};

test('a v1 row and a v2 row of one record land on the same key', () => {
  // The row carries what the database holds, whatever version wrote its fingerprint.
  const row = {
    ts: RECORD.fixTime, deviceTime: RECORD.deviceTime, lat: RECORD.latitude, lon: RECORD.longitude,
    speedKmh: RECORD.speedKmh, gpsValid: true, attributes: RECORD.attributes,
  };
  assert.equal(rowKey(row, { imei: RECORD.imei }), contentKey(RECORD));
});

test('the fix is part of the key only when the run can supply it everywhere', () => {
  const invalid = { ...RECORD, gpsValid: false, speedKmh: 0 };
  const valid = { ...RECORD, speedKmh: 0 };
  // With the fix known, an invalid record and a valid one are different records.
  assert.notEqual(contentKey(invalid), contentKey(valid));
  // When the device log cannot report the fix, every leg leaves it out and they compare again.
  assert.equal(contentKey(invalid, { fixKnown: false }), contentKey(valid, { fixKnown: false }));
});

test('an unverified row keeps the version prefix of the identity it carries', () => {
  const v2 = contentKey(RECORD);
  assert.equal(unverifiedKey(`unverified:v1:${v2}`), v2);
  const bare = contentKey(RECORD, { fixKnown: false }).slice(3);
  assert.equal(unverifiedKey(`unverified:v1:${bare}`), bare);
  assert.equal(unverifiedKey('legacy'), null);
  assert.equal(unverifiedKey(null), null);
});

test('an invalid record with a device speed keys like the row the writer stores', () => {
  // The writer keeps no speed for a record without a usable fix; the key has to agree, or the record
  // is reported as missing and extra at once.
  const device = { ...RECORD, gpsValid: false, speedKmh: 55 };
  const row = {
    ts: RECORD.fixTime, deviceTime: RECORD.deviceTime, lat: RECORD.latitude, lon: RECORD.longitude,
    speedKmh: 0, gpsValid: false, attributes: RECORD.attributes,
  };
  assert.equal(contentKey(device), rowKey(row, { imei: RECORD.imei }));
});

test('a sample with valid true and zero satellites is no fix', () => {
  // The writer stores this record with gpsValid false, so a comparison that read the flag first would
  // call it a fix and report every such record as a difference.
  assert.equal(fixOfLine({ valid: true, sats: 0 }), false);
  assert.equal(fixOfLine({ valid: true, sats: 0, sat: 0 }), false);
  assert.equal(fixOfLine({ valid: false, sats: 9 }), false);
  assert.equal(fixOfLine({ valid: true, sats: 9 }), true);
  assert.equal(fixOfLine({ sats: 9 }), true);
  assert.equal(fixOfLine({ valid: true }), true);
  assert.equal(fixOfLine({}), undefined);
});

test('a reported count of zero is no fix even when the position says it is valid', () => {
  const position = { valid: true, latitude: 24.7, longitude: 46.6, attributes: { sat: 0 } };
  assert.equal(fixOfTraccarPosition(position), false);
  assert.equal(fixOfTraccarPosition({ valid: true, latitude: 24.7, longitude: 46.6, attributes: { sat: 9 } }), true);
  assert.equal(fixOfTraccarPosition({ valid: false, latitude: 24.7, longitude: 46.6, attributes: { sat: 9 } }), false);
});

test('a sample that does not report its fix is visible as a weaker run', () => {
  assert.equal(fixOfLine({ sats: 9 }), true);
  assert.equal(fixOfLine({ valid: false }), false);
  assert.equal(fixOfLine({}), undefined);
});

// --- identity attributes versus stored attributes (Phase 1) -------------------------------------
//
// Phase 1 stores more than the identity hashes: the identity keys stay at the top level of the row's
// attributes, and everything else (standard keys, the bounded raw bag) is stored beside them. The
// comparison rebuilds a row's key from the row, so it has to hash exactly what the writer hashed.
const WRITE = (identityAttrs) =>
  positionFingerprintV2({
    imei: RECORD.imei,
    deviceTime: RECORD.deviceTime,
    fixTime: RECORD.fixTime,
    latitude: RECORD.latitude,
    longitude: RECORD.longitude,
    speedKmh: RECORD.speedKmh,
    gpsValid: true,
    attributes: identityAttrs,
  });

const ROW_OF = (storedAttrs) => ({
  ts: RECORD.fixTime,
  deviceTime: RECORD.deviceTime,
  lat: RECORD.latitude,
  lon: RECORD.longitude,
  speedKmh: RECORD.speedKmh,
  gpsValid: true,
  attributes: storedAttrs,
});

test('a Teltonika row keeps its identity when the extra attributes are stored beside it', () => {
  // io113 is the identity source, so batteryLevelPct is in the identity and the rebuild sees it.
  const identity = { ignition: true, externalVoltageMv: 12400, batteryVoltageMv: 4100, batteryLevelPct: 85 };
  const stored = { ...identity, gsmSignal: 71, odometerM: 15200, 'raw.io113': 85, 'raw.rssi': 71 };
  const written = WRITE(identity);
  assert.equal(rowKey(ROW_OF(stored), { imei: RECORD.imei }), written);
  assert.equal(contentKey({ ...RECORD, attributes: identity }), written);
});

test('a GT06 row whose battery level came from Traccar keeps its identity', () => {
  // Traccar reports `batteryLevel` for families that have no io113. The value is stored, but it is not
  // an identity input: the row records which map its fingerprint came from, so the rebuild uses that
  // map and lands on the same key the writer computed.
  const identity = { ignition: true, externalVoltageMv: 12400, batteryVoltageMv: 4100 }; // no io113
  const stored = { ...identity, batteryLevelPct: 85, gsmSignal: 71, v2IdentityAttributes: JSON.stringify(identity) };
  const written = WRITE(identity);
  assert.equal(rowKey(ROW_OF(stored), { imei: RECORD.imei }), written);
});

test('a row written before the reserved key existed still rebuilds from its flat map', () => {
  // Historical rows have no recorded identity. Their fingerprint was computed from the identity keys
  // in the flat map, so reading those keys is the compatible rule - no bulk rewrite needed.
  const identity = { ignition: true, externalVoltageMv: 12400, batteryVoltageMv: 4100, batteryLevelPct: 85 };
  const written = WRITE(identity);
  assert.equal(rowKey(ROW_OF({ ...identity, gsmSignal: 71 }), { imei: RECORD.imei }), written);
});

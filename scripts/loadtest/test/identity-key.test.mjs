// Permanent regression tests for the two ways the load-test comparison mis-keyed records.
//
// One: the legs hashed with v1 while the writer stores v2, and only the stored leg carried the fix, so
// a matching record could be reported as missing and extra at the same time. Two: an unverified row's
// identity was stripped to its bare digest, which could never equal the `v2:<digest>` key the other
// legs use, so it matched nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { contentKey, rowKey, unverifiedKey, fixOfLine, fixOfTraccarPosition } from '../identity-key.mjs';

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

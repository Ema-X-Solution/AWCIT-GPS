// Permanent regression tests for the two ways the load-test comparison mis-keyed records.
//
// One: the legs hashed with v1 while the writer stores v2, and only the stored leg carried the fix, so
// a matching record could be reported as missing and extra at the same time. Two: an unverified row's
// identity was stripped to its bare digest, which could never equal the `v2:<digest>` key the other
// legs use, so it matched nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { contentKey, rowKey, unverifiedKey } from '../identity-key.mjs';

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

import test from 'node:test';
import assert from 'node:assert/strict';
import { crc16x25, decodeGpsFrame, gpsFlags, gpsFrame, loginFrame } from '../gt06-frames.mjs';

// Two regressions from the first acceptance run, kept so they cannot come back:
//  1. the login identifier was written as decimal bytes instead of BCD, so Traccar did not recognise
//     the device and closed the socket without answering;
//  2. the hemisphere flags were inverted, so every northern position was stored in the south.

test('the login identifier is BCD, byte for byte', () => {
  const bytes = loginFrame('869000000000555', 1);
  assert.equal(bytes[0], 0x78);
  assert.equal(bytes[1], 0x78);
  assert.equal(bytes[3], 0x01);
  // 0 + 869000000000555 as 8 BCD bytes: 08 69 00 00 00 00 05 55
  assert.deepEqual([...bytes.subarray(4, 12)], [0x08, 0x69, 0x00, 0x00, 0x00, 0x00, 0x05, 0x55]);
  // What Traccar reads: the hex of those bytes with the leading character dropped.
  assert.equal(bytes.subarray(4, 12).toString('hex').slice(1), '869000000000555');
});

test('a decimal pair written as a number is what the bug looked like', () => {
  // The old line was Number('69') === 69 === 0x45, and the identifier became 0845000000000537.
  const wrong = Buffer.from([0x08, 0x45, 0x00, 0x00, 0x00, 0x00, 0x05, 0x37]).toString('hex');
  assert.notEqual(wrong.slice(1), '869000000000555');
  assert.equal(wrong.slice(1), '845000000000537');
});

test('latitude is negated when bit 10 is clear, longitude when bit 11 is set', () => {
  assert.equal(Boolean(gpsFlags(24.75, 46.63, 0) & (1 << 10)), true, 'north sets bit 10');
  assert.equal(Boolean(gpsFlags(-24.75, 46.63, 0) & (1 << 10)), false, 'south clears bit 10');
  assert.equal(Boolean(gpsFlags(24.75, 46.63, 0) & (1 << 11)), false, 'east clears bit 11');
  assert.equal(Boolean(gpsFlags(24.75, -46.63, 0) & (1 << 11)), true, 'west sets bit 11');
});

test('a position survives the frame in all four quadrants', () => {
  const when = new Date(Date.UTC(2026, 11, 15, 21, 30, 15));
  const quadrants = [
    [24.7136, 46.6753], // north-east: Riyadh
    [24.7136, -46.6753], // north-west
    [-24.7136, 46.6753], // south-east
    [-24.7136, -46.6753], // south-west
    [-33.8688, 151.2093], // south-east, Sydney
    [51.5074, -0.1278], // north-west, London
  ];
  for (const [lat, lon] of quadrants) {
    const bytes = gpsFrame({ when, lat, lon, kmh: 63, course: 271, serial: 7 });
    const decoded = decodeGpsFrame(bytes);
    assert.ok(Math.abs(decoded.lat - lat) < 1e-4, `lat ${lat} decoded as ${decoded.lat}`);
    assert.ok(Math.abs(decoded.lon - lon) < 1e-4, `lon ${lon} decoded as ${decoded.lon}`);
    assert.equal(decoded.kmh, 63);
    assert.equal(decoded.course, 271);
    assert.equal(decoded.valid, true);
    assert.equal(decoded.satellites, 9);
    assert.deepEqual(decoded.time, { year: 2026, month: 12, day: 15, hour: 21, minute: 30, second: 15 });
  }
});

test('the frame length and CRC are the ones the decoder checks', () => {
  const when = new Date(Date.UTC(2026, 11, 15, 21, 30, 15));
  const bytes = gpsFrame({ when, lat: 24.75, lon: 46.63, kmh: 42, course: 45, serial: 3 });
  assert.equal(bytes[2], bytes.length - 5, 'length byte counts protocol+content+serial+crc');
  assert.equal(bytes.readUInt16BE(bytes.length - 2), 0x0d0a, 'frame ends with 0d 0a');
  const crc = bytes.readUInt16BE(bytes.length - 4);
  assert.equal(crc, crc16x25(bytes.subarray(2, bytes.length - 4)), 'crc covers length through serial');
});

import { parseForwardBody } from '../src/forward/traccar-payload';

/** PostgreSQL holds neither NUL nor half a surrogate pair, and one such row failed its whole batch. */
const row = (attributes: Record<string, unknown>, fixTime = '2026-12-24T10:00:00.000Z') => ({
  position: { protocol: 'teltonika', fixTime, deviceTime: fixTime, serverTime: fixTime, valid: true, latitude: 24.7, longitude: 46.6, speed: 0, attributes },
  device: { uniqueId: '356938035643809' },
});

test('unstorable characters are replaced in values, keys and nested values', () => {
  const { records, rejected } = parseForwardBody(row({ note: 'a\u0000b', half: 'x\ud800', 'k\u0000': 1, nested: { list: ['\udc00'] } }));
  expect(rejected).toEqual([]);
  expect(records).toHaveLength(1);
  const stored = JSON.stringify(records[0].position);
  expect(stored).not.toMatch(/\\u0000|\\ud800|\\udc00/);
  expect(stored).toContain('a\ufffdb');
});

test('the records beside it are kept, and ordinary text keeps its identity', () => {
  const { records } = parseForwardBody([
    row({ note: 'ok' }), row({ note: '\u0000' }, '2026-12-24T10:01:00.000Z'), row({ note: 'شاحنة \u{1F69A}' }, '2026-12-24T10:02:00.000Z'),
  ]);
  expect(records).toHaveLength(3);
  expect(records[0].fingerprint).toBe(parseForwardBody(row({ note: 'ok' })).records[0].fingerprint);
  expect(JSON.stringify(records[2].position)).toContain('شاحنة \u{1F69A}');
});

test('an answer to a command is cleaned as well', () => {
  const { replies } = parseForwardBody(row({ result: 'IMEI\u0000 ok' }));
  expect(replies[0].text).toBe('IMEI\ufffd ok');
});

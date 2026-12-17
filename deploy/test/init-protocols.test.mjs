// The list a batch hands to Traccar, and the checks that run before the first write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEnabledList, missingProtocols } from '../traccar/init-protocols.mjs';

test('an unset list keeps the deployment on GT06 alone', () => {
  assert.deepEqual(parseEnabledList(''), [{ protocol: 'gt06', port: 5023 }]);
  assert.deepEqual(parseEnabledList(undefined), [{ protocol: 'gt06', port: 5023 }]);
});

test('a list opens each protocol on its own port', () => {
  assert.deepEqual(parseEnabledList('gt06:5023,gl200:5004'), [
    { protocol: 'gt06', port: 5023 },
    { protocol: 'gl200', port: 5004 },
  ]);
});

test('the single-protocol variables still work', () => {
  assert.deepEqual(parseEnabledList('', { protocol: 'gt06', port: '5023' }), [{ protocol: 'gt06', port: 5023 }]);
});

test('a protocol named twice is refused instead of the last port winning', () => {
  assert.throws(() => parseEnabledList('gt06:5023,gt06:5004'), /named twice/);
});

test('two protocols on one port are refused', () => {
  assert.throws(() => parseEnabledList('gt06:5023,gl200:5023'), /port 5023/);
});

test('an entry that is not protocol:port is refused', () => {
  assert.throws(() => parseEnabledList('gl200'), /not protocol:port/);
  assert.throws(() => parseEnabledList('gl200:'), /not protocol:port/);
  assert.throws(() => parseEnabledList('gl200:99999'), /not protocol:port/);
});

test('a name Traccar does not have is reported before anything is written', () => {
  // The caller validates the whole list up front: with one unknown name, no protocol is touched.
  const known = new Set(['gt06', 'gl200', 'teltonika']);
  assert.deepEqual(missingProtocols(['gt06', 'gl200'], known), []);
  assert.deepEqual(missingProtocols(['gt06', 'gl2000'], known), ['gl2000']);
});

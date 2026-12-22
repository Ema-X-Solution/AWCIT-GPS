// The check that turns "the script ran" into "Traccar is actually serving it".
//
// On 2026-12-22 the server ran an older copy of init-protocols.mjs against the new compose file: the
// list asked for teltonika:5027, the old code ignored it, and 5027 had no listener for two minutes
// while every step exited 0. verifyApplied is the read-back that would have failed loudly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyApplied } from '../traccar/init-protocols.mjs';

const row = (protocol, port, transport = 'TCP') => ({ protocol, port, transport });

test('passes when every requested protocol is enabled on its port over TCP', () => {
  const wanted = new Map([['teltonika', 5027], ['gt06', 5023]]);
  const protocols = [row('teltonika', 5027), row('gt06', 5023), row('gl200', 5004, 'DISABLED')];
  assert.deepEqual(verifyApplied(wanted, protocols), []);
});

test('catches the incident: a requested protocol left disabled', () => {
  const wanted = new Map([['teltonika', 5027], ['gt06', 5023]]);
  const protocols = [row('teltonika', 5027, 'DISABLED'), row('gt06', 5023)];
  const problems = verifyApplied(wanted, protocols);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /teltonika is DISABLED, not TCP/);
});

test('catches a protocol enabled on the wrong port', () => {
  const wanted = new Map([['teltonika', 5027]]);
  assert.deepEqual(verifyApplied(wanted, [row('teltonika', 5028)]), ['teltonika is on 5028, not 5027']);
});

test('catches a protocol Traccar does not have at all', () => {
  const wanted = new Map([['teltonika', 5027]]);
  assert.deepEqual(verifyApplied(wanted, []), ["teltonika is not in Traccar's protocol table at all"]);
});

test('reports every problem, not only the first', () => {
  const wanted = new Map([['teltonika', 5027], ['gt06', 5023], ['gl200', 5004]]);
  const problems = verifyApplied(wanted, [row('teltonika', 5028), row('gt06', 5023, 'DISABLED')]);
  assert.equal(problems.length, 3);
});

test('an empty list has nothing to verify', () => {
  assert.deepEqual(verifyApplied(new Map(), []), []);
});

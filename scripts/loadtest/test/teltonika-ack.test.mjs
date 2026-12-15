// The acknowledgement reader, on the cases that were measured against the old counter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAckReader } from '../teltonika-ack.mjs';

const login = Buffer.from([0x01]);
const ack = (n) => Buffer.from([0, 0, 0, n]);

test('a full acknowledgement counts its records', () => {
  const r = createAckReader();
  assert.deepEqual(r.push(login), { login: true, refused: false, acks: 0, frames: 0, unexpected: 0 });
  assert.equal(r.push(ack(3)).acks, 3);
});

test('two acknowledgements in one segment count the sum', () => {
  const r = createAckReader();
  r.push(login);
  const out = r.push(Buffer.concat([ack(3), ack(2)]));
  assert.equal(out.acks, 5);
  assert.equal(out.frames, 2);
});

test('one acknowledgement split across two segments still counts once', () => {
  const r = createAckReader();
  r.push(login);
  const frame = ack(3);
  // The old counter saw 2 bytes, then 2 bytes, and counted nothing at all.
  assert.equal(r.push(frame.subarray(0, 2)).acks, 0);
  assert.equal(r.push(frame.subarray(2)).acks, 3);
});

test('the login answer must be 0x01 and is not counted as a record', () => {
  const r = createAckReader();
  assert.equal(r.push(Buffer.from([0x00])).refused, true);
  assert.equal(r.loggedIn, false);
  const ok = createAckReader();
  const out = ok.push(Buffer.concat([login, ack(4)]));
  assert.equal(out.login, true);
  assert.equal(out.acks, 4);
});

test('a byte that cannot start a message is reported, not counted', () => {
  const r = createAckReader();
  r.push(login);
  const out = r.push(Buffer.concat([Buffer.from([0x7f]), ack(2)]));
  assert.equal(out.unexpected, 1);
  assert.equal(out.acks, 2);
});

test('a login answer arriving with the first ack in one segment is read in order', () => {
  const r = createAckReader();
  const out = r.push(Buffer.concat([login, ack(1), ack(1)]));
  assert.equal(out.login, true);
  assert.equal(out.acks, 2);
});

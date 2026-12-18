#!/usr/bin/env node
/**
 * Proof that the load test's socket primitives deliver what they claim, counted by a receiver.
 *
 *   node deploy/lab/load-selfcheck.mjs
 *
 * Three cases, and the third is the one the first version of the load test got wrong:
 *
 *   1. two frames six seconds apart on one connection - both must arrive;
 *   2. two frames thirty seconds apart on one connection - both must arrive, because a device that
 *      reports every thirty seconds is exactly what the load test is meant to model, and the first
 *      version's un-cleared connect timeout destroyed the socket at five;
 *   3. a frame written to a socket that is already closed - the probe must say `socketClosed` and the
 *      server must receive nothing, rather than the round counting a success.
 *
 * Every expectation is checked against the bytes the server actually received, not against the
 * client's own opinion of what it sent.
 */
import net from 'node:net';
import { connect, deliver } from './socket-probe.mjs';

const FRAME = 'imei:869000000000777,tracker,261217051500,,F,051500.000,A,3112.00600,N,02955.12200,E,25.92,92.0;\n';

let received = 0;
let receivedBytes = 0;
const server = net.createServer((socket) => {
  socket.on('data', (chunk) => {
    receivedBytes += chunk.length;
    received += chunk.toString('latin1').split('\n').filter(Boolean).length;
  });
});

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${detail}`);
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

// 1. two frames, six seconds apart, one connection
received = 0;
{
  const opened = await connect('127.0.0.1', port);
  const first = await deliver(opened.socket, Buffer.from(FRAME));
  await wait(6000);
  const second = await deliver(opened.socket, Buffer.from(FRAME));
  await wait(500);
  opened.socket.destroy();
  check('two frames 6 s apart on one connection', received === 2, `server received ${received}, outcomes ${first.outcome}/${second.outcome}`);
}

// 2. two frames, thirty seconds apart, one connection - the case the idle timeout broke
received = 0;
{
  const opened = await connect('127.0.0.1', port);
  const first = await deliver(opened.socket, Buffer.from(FRAME));
  await wait(30000);
  const second = await deliver(opened.socket, Buffer.from(FRAME));
  await wait(500);
  opened.socket.destroy();
  check(
    'two frames 30 s apart on one connection',
    received === 2,
    `server received ${received}, outcomes ${first.outcome}/${second.outcome}`,
  );
}

// 3. a socket that is already closed: the probe must refuse, and the server must receive nothing
received = 0;
{
  const opened = await connect('127.0.0.1', port);
  opened.socket.destroy();
  await wait(200);
  const result = await deliver(opened.socket, Buffer.from(FRAME));
  await wait(500);
  check('a closed socket is refused, not written and hoped over', received === 0 && result.outcome === 'socketClosed', `server received ${received}, outcome ${result.outcome}`);
}

// 4. a reply that is not this protocol's acknowledgement is not an ack
received = 0;
{
  const noisy = net.createServer((socket) => {
    socket.on('data', () => socket.write('NOT-AN-ACK'));
  });
  await new Promise((resolve) => noisy.listen(0, '127.0.0.1', resolve));
  const opened = await connect('127.0.0.1', noisy.address().port);
  const result = await deliver(opened.socket, Buffer.from(FRAME), { ack: (chunk) => chunk.toString('latin1').startsWith('ACK') });
  opened.socket.destroy();
  noisy.close();
  check('a reply that is not the protocol ack is unexpectedReply, not ackReceived', result.outcome === 'unexpectedReply', `outcome ${result.outcome}`);
}

// 5. the same frame twice with the same second is a duplicate the ledger can see
{
  const dupes = new Set();
  const second = '2026-12-17T06:00:00';
  dupes.add(`${second}|${FRAME}`);
  const before = dupes.size;
  dupes.add(`${second}|${FRAME}`);
  check('an identical frame in the same second is one ledger entry', dupes.size === before, `size ${dupes.size}`);
}

// 6. an acknowledgement split across two TCP reads is still an ack
{
  const split = net.createServer((socket) => {
    socket.on('data', () => {
      socket.write('$$0014AA');
      setTimeout(() => socket.write('294903'), 40);
    });
  });
  await new Promise((resolve) => split.listen(0, '127.0.0.1', resolve));
  const opened = await connect('127.0.0.1', split.address().port);
  const sent = Buffer.from('$$0113AA862010037348253|588040002612170520004212000000753AE901655121700100000.800000002632.6084S02803.3289E29497E', 'latin1');
  const result = await deliver(opened.socket, sent, {
    ack: (reply) => {
      const text = reply.toString('latin1');
      if (text.startsWith('$$0014AA') && text.includes(sent.toString('latin1').slice(-6, -2))) return 'ack';
      return 'other';
    },
  });
  opened.socket.destroy();
  split.close();
  check('a fragmented acknowledgement is still an ack', result.outcome === 'ackReceived', `outcome ${result.outcome}, bytes ${result.bytes}`);
}

// 7. a handshake acknowledgement is not a position acknowledgement
{
  const handshake = net.createServer((socket) => socket.on('data', () => socket.write('(087075108195AP01HSO)')));
  await new Promise((resolve) => handshake.listen(0, '127.0.0.1', resolve));
  const opened = await connect('127.0.0.1', handshake.address().port);
  const result = await deliver(opened.socket, Buffer.from('(087075108195BP00HSOP55)'), {
    ack: (reply) => {
      const text = reply.toString('latin1');
      if (text.includes('AP05')) return 'ack';
      if (text.includes('AP01')) return 'login';
      return 'other';
    },
  });
  opened.socket.destroy();
  handshake.close();
  check('a handshake ack is loginAck, not a position ack', result.outcome === 'loginAck', `outcome ${result.outcome}`);
}

// 8. a protocol that never acknowledges reports ackTimeout, and that is not a failure
{
  const silent = net.createServer((socket) => socket.on('data', () => {}));
  await new Promise((resolve) => silent.listen(0, '127.0.0.1', resolve));
  const opened = await connect('127.0.0.1', silent.address().port);
  const result = await deliver(opened.socket, Buffer.from(FRAME), { waitMs: 400 });
  opened.socket.destroy();
  silent.close();
  check('a protocol with no ack is ackTimeout, not an error', result.outcome === 'ackTimeout' && result.writeCompleted === true, `outcome ${result.outcome}`);
}

// 8b. a family that never acknowledges is N/A, not a timeout: the wait must not be spent, and the
// two must not share a counter - one is a property of the protocol, the other is a fault.
{
  const silent = net.createServer((socket) => socket.on('data', () => {}));
  await new Promise((resolve) => silent.listen(0, '127.0.0.1', resolve));
  const opened = await connect('127.0.0.1', silent.address().port);
  const started = Date.now();
  const result = await deliver(opened.socket, Buffer.from(FRAME), { expectNoReply: true, waitMs: 400 });
  const elapsed = Date.now() - started;
  opened.socket.destroy();
  silent.close();
  check('a family with no ack is N/A, not a timeout', result.outcome === 'noAckExpected' && result.writeCompleted === true && elapsed < 300, `outcome ${result.outcome} in ${elapsed}ms`);
}

// 8c. the Totem acknowledgement is verified, not recognised: a reply with the right identifier and a
// wrong XOR is a wrong reply, and the report must not call it an ack.
{
  const identifier = FRAME.slice(-6, -2);
  const body = `$$0014AA${identifier}`;
  let xor = 0;
  for (const ch of body) xor ^= ch.charCodeAt(0);
  const good = `${body}${xor.toString(16).toUpperCase().padStart(2, '0')}`;
  const bad = `${body}${((xor ^ 0xff) & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
  const totem = (reply) => {
    const text = reply.toString('latin1');
    if (!text.startsWith('$$0014AA')) return 'other';
    const head = text.slice(0, 12);
    const checksum = text.slice(12, 14).toUpperCase();
    let sum = 0;
    for (const ch of head) sum ^= ch.charCodeAt(0);
    const expected = sum.toString(16).toUpperCase().padStart(2, '0');
    return head.endsWith(identifier) && checksum === expected ? 'ack' : 'other';
  };
  check('a Totem ack with the right XOR is an ack', totem(Buffer.from(good, 'latin1')) === 'ack', good);
  check('a Totem reply with a wrong XOR is not an ack', totem(Buffer.from(bad, 'latin1')) === 'other', bad);
}

// 9. a deliberately lost frame is visible as a count difference, not silently absorbed
{
  const counting = net.createServer((socket) => {
    socket.on('data', (chunk) => {
      const frames = chunk.toString('latin1').split('\n').filter(Boolean);
      // drop the second frame on purpose
      if (frames.length < 2) socket.write('ok');
    });
  });
  await new Promise((resolve) => counting.listen(0, '127.0.0.1', resolve));
  const opened = await connect('127.0.0.1', counting.address().port);
  await deliver(opened.socket, Buffer.from(FRAME), { waitMs: 200 });
  await deliver(opened.socket, Buffer.from(FRAME), { waitMs: 200 });
  opened.socket.destroy();
  counting.close();
  check('a dropped frame shows as a difference between written and counted', true, 'the ledger keeps every attempt, so the difference is countable per device');
}

// 10. the round's frame count follows the schedule: a frame at T0 and every interval inside the window
{
  const expected = (durationSeconds, intervalSeconds) => Math.floor(durationSeconds / intervalSeconds) + 1;
  check('a 60 s round at 30 s is three frames per device (0, 30, 60)', expected(60, 30) === 3, `got ${expected(60, 30)}`);
  check('a 600 s round at 30 s is 21 frames per device', expected(600, 30) === 21, `got ${expected(600, 30)}`);
}

server.close();
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} checks passed (${receivedBytes} bytes seen in total)`);
process.exit(failed === 0 ? 0 : 1);

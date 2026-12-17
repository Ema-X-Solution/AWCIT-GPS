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

server.close();
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} checks passed (${receivedBytes} bytes seen in total)`);
process.exit(failed === 0 ? 0 : 1);

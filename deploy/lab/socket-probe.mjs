/**
 * The two socket primitives the load test is built from, in one place so they can be tested alone.
 *
 * The first version of the load test armed `socket.setTimeout(5000)` and never cleared it, so a
 * persistent connection was destroyed five seconds after it was opened: the second frame of a round
 * went to a closed socket while the round counted it as sent. Two frames that reached the server
 * became one stored position, and nothing in the report said why. That is the defect these
 * primitives exist to make impossible:
 *
 *   - the connect timeout covers the connect only, and is cleared the moment the connection opens;
 *   - there is no idle timeout at all, because an idle device is a normal device;
 *   - a write that gets no answer is `ackTimeout`, a socket that closes is `socketClosed`, and a
 *     failed write is `writeFailed` - none of them is a success;
 *   - a closed or unwritable socket is refused before writing, not written to and hoped over.
 *
 * `deploy/lab/load-selfcheck.mjs` exercises these against a local server that counts the bytes it
 * actually receives, so the claim "the frame was delivered" is made by the receiver.
 */
import net from 'node:net';

/** Open one connection. The timeout covers connecting; nothing covers being idle. */
export const connect = (host, port, { connectTimeoutMs = 5000 } = {}) =>
  new Promise((resolve) => {
    const started = Date.now();
    const socket = net.connect({ host, port });
    let settled = false;
    const settle = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      socket.destroy();
      settle({ error: 'CONNECT_TIMEOUT', connectMs: Date.now() - started });
    }, connectTimeoutMs);
    socket.once('connect', () => {
      // The connect deadline is over the moment the connection exists. Leaving it armed is what
      // closed a healthy persistent socket five seconds later.
      socket.setTimeout(0);
      socket.setNoDelay(true);
      settle({ socket, connectMs: Date.now() - started });
    });
    socket.once('error', (err) => settle({ error: err.code ?? err.message, connectMs: Date.now() - started }));
    socket.resume();
  });

/**
 * Write one frame and report what actually happened to it.
 *
 * Outcomes, and what each one means:
 *   ackReceived     - the reply matched this protocol's acknowledgement for THIS frame;
 *   loginAck        - the reply is the protocol's handshake acknowledgement, not a position ack;
 *   unexpectedReply - bytes came back that are neither, so they prove nothing about this frame;
 *   ackTimeout      - the write completed and nothing came back within the wait. For a protocol that
 *                     never acknowledges a position this is the normal, expected outcome;
 *   writeFailed     - the socket errored while writing;
 *   socketClosed    - the socket was already closed, or closed before any answer arrived.
 *
 * Replies are accumulated for `lingerMs` before the outcome is decided, because TCP splits and
 * coalesces: one acknowledgement can arrive in two reads, and two can arrive in one.
 */
export const deliver = (socket, buf, { waitMs = 3000, lingerMs = 150, ack, expectNoReply = false } = {}) =>
  new Promise((resolve) => {
    const started = Date.now();
    if (!socket || socket.destroyed || !socket.writable) {
      resolve({ outcome: 'socketClosed', ms: 0 });
      return;
    }
    let settled = false;
    let received = Buffer.alloc(0);
    let written = false;
    let linger = null;
    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(linger);
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
      socket.removeListener('close', onClose);
    };
    const finish = (outcome, extra = {}) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ outcome, ms: Date.now() - started, writeCompleted: written, ...extra });
    };
    const decide = () => {
      if (!ack) {
        finish('unexpectedReply', { ackMs: Date.now() - started, bytes: received.length });
        return;
      }
      const verdict = ack(received);
      finish(verdict === 'ack' ? 'ackReceived' : verdict === 'login' ? 'loginAck' : 'unexpectedReply', {
        ackMs: Date.now() - started,
        bytes: received.length,
      });
    };
    const onData = (chunk) => {
      received = Buffer.concat([received, chunk]);
      // Wait for the reply to stop arriving before judging it: a fragmented ack must not be read as a
      // wrong one, and a second reply must not be lost.
      clearTimeout(linger);
      linger = setTimeout(decide, lingerMs);
    };
    const onError = (err) => finish('writeFailed', { code: err.code ?? err.message });
    const onClose = () => finish(received.length ? 'unexpectedReply' : 'socketClosed', { closedMs: Date.now() - started });
    const timer = setTimeout(() => finish('ackTimeout'), waitMs);
    // `on`, not `once`: a reply can arrive in several reads, and a once-listener drops the rest of a
    // fragmented acknowledgement and then judges the fragment as a wrong reply.
    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('close', onClose);
    // The write callback is the only thing that says the bytes reached the socket buffer; a write that
    // errored must never be counted as attempted-and-sent.
    socket.write(buf, (err) => {
      if (err) { finish('writeFailed', { code: err.code ?? err.message }); return; }
      written = true;
      // A protocol that never answers has no timeout to wait for: waiting three seconds and calling the
      // silence `ackTimeout` mixes "this family does not acknowledge" with "an acknowledgement we
      // required never came", and the second is the only one that is a fault.
      if (expectNoReply) finish('noAckExpected', { ackMs: null });
    });
  });

/** The nearest-rank percentile, over the values actually collected. */
export const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
};

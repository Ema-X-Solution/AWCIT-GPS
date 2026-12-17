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
 *   ackReceived  - the reply matched the protocol's own acknowledgement shape;
 *   bytesReceived / unexpectedReply - bytes came back but not the shape this protocol acknowledges with;
 *   ackTimeout   - the write completed and nothing came back within the wait. Not a delivery claim:
 *                  some protocols never acknowledge a position, and a refused frame looks the same;
 *   writeFailed  - the socket errored while writing;
 *   socketClosed - the socket was already closed, or closed before any answer arrived.
 */
export const deliver = (socket, buf, { waitMs = 3000, ack } = {}) =>
  new Promise((resolve) => {
    const started = Date.now();
    if (!socket || socket.destroyed || !socket.writable) {
      resolve({ outcome: 'socketClosed', ms: 0 });
      return;
    }
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
      socket.removeListener('close', onClose);
    };
    const finish = (outcome, extra = {}) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ outcome, ms: Date.now() - started, ...extra });
    };
    // Bytes back are not the same as an acknowledgement. Each protocol answers with its own shape, so
    // the caller passes the test for its own protocol; without one, any bytes are reported as
    // `bytesReceived` and never as an ack.
    const onData = (chunk) => {
      if (!ack) finish('bytesReceived', { ackMs: Date.now() - started, bytes: chunk.length });
      else if (ack(chunk)) finish('ackReceived', { ackMs: Date.now() - started, bytes: chunk.length });
      else finish('unexpectedReply', { ackMs: Date.now() - started, bytes: chunk.length });
    };
    const onError = (err) => finish('writeFailed', { code: err.code ?? err.message });
    const onClose = () => finish('socketClosed', { closedMs: Date.now() - started });
    const timer = setTimeout(() => finish('ackTimeout'), waitMs);
    socket.once('data', onData);
    socket.once('error', onError);
    socket.once('close', onClose);
    socket.write(buf, (err) => {
      if (err) finish('writeFailed', { code: err.code ?? err.message });
    });
  });

/** The nearest-rank percentile, over the values actually collected. */
export const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
};

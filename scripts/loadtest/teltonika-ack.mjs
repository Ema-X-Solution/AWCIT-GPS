// Reading Teltonika's answers off a TCP stream.
//
// The codec does not put message boundaries in the byte stream: the login answer is a single 0x01, and
// every record acknowledgement is four bytes, three zeros and a record count. Two acks can arrive in
// one segment, and one ack can arrive in two segments. A counter that looks at each data event on its
// own therefore over-counts, under-counts, or both, which is why the simulator's ack total could not be
// trusted. This reads the stream instead: bytes are appended to a buffer and only complete messages are
// consumed.

const ACK_BYTES = 4;

/**
 * A reader for one connection.
 *
 * push() takes whatever the socket handed over and returns what became complete:
 *   login      the login was answered with 0x01
 *   refused    the login answer was not 0x01
 *   acks       record acknowledgements completed by this push, counted as the records they name
 *   frames     how many acknowledgement frames those acks came from
 *   unexpected bytes that cannot start a message, kept so a broken stream is visible rather than silent
 */
export function createAckReader() {
  let buffer = Buffer.alloc(0);
  let loggedIn = false;
  return {
    get loggedIn() {
      return loggedIn;
    },
    push(chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      const out = { login: false, refused: false, acks: 0, frames: 0, unexpected: 0 };
      if (!loggedIn) {
        if (buffer.length < 1) return out;
        if (buffer[0] !== 0x01) {
          out.refused = true;
          buffer = Buffer.alloc(0);
          return out;
        }
        loggedIn = true;
        out.login = true;
        buffer = buffer.subarray(1);
      }
      while (buffer.length >= ACK_BYTES) {
        if (buffer[0] === 0 && buffer[1] === 0 && buffer[2] === 0) {
          out.acks += buffer[3];
          out.frames += 1;
          buffer = buffer.subarray(ACK_BYTES);
          continue;
        }
        // Not an acknowledgement. Drop one byte and try again from the next, so one bad byte cannot
        // stall the stream or be counted as a record.
        out.unexpected += 1;
        buffer = buffer.subarray(1);
      }
      return out;
    },
  };
}

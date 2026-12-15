// The GT06 frames, as bytes, in one place so the simulator and its tests cannot drift apart.
//
// Written from Traccar 6.18.1's own decoder (Gt06ProtocolDecoder.decodeGps through the three-argument
// overload: hasLength=false, hasSatellites=true, hasSpeed=true, longSpeed=false, swapFlags=false) and
// its frame decoder (78 78, one length byte, payload, 0d 0a, where the length counts
// protocol+content+serial+crc).
//
// Two details here are the ones that were wrong once and are now tested:
//  - the login identifier is BCD, so each byte carries two decimal digits and is parsed as hex;
//  - latitude is negated when hemisphere bit 10 is CLEAR, while longitude is negated when bit 11 is
//    SET. The two hemispheres are not spelled the same way.

export const u16 = (v) => {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(v & 0xffff, 0);
  return b;
};

export const u32 = (v) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(v >>> 0, 0);
  return b;
};

/** CRC-16/X25, which is what GT06 frames carry. */
export function crc16x25(buf) {
  let crc = 0xffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0x8408 : crc >>> 1;
  }
  return ~crc & 0xffff;
}

/** One frame: 78 78, length, protocol, content, serial, crc, 0d 0a. */
export function frame(protocol, content, serial) {
  const body = Buffer.concat([Buffer.from([protocol]), content, u16(serial)]);
  const length = body.length + 2; // the two CRC bytes
  const head = Buffer.from([0x78, 0x78, length]);
  const crc = crc16x25(Buffer.concat([Buffer.from([length]), body]));
  return Buffer.concat([head, body, u16(crc), Buffer.from([0x0d, 0x0a])]);
}

/**
 * The login frame: the IMEI as 8 BCD bytes behind a leading 0, then the serial.
 *
 * Traccar reads the identifier as the hex of those 8 bytes with the first character dropped, so the
 * bytes have to be the decimal digit pairs read as hex. Writing the decimal pair as a number instead
 * produced an identifier Traccar did not know, and it dropped the socket without an answer.
 */
export function loginFrame(imei, serial) {
  const padded = `0${imei}`;
  const id = Buffer.alloc(8);
  for (let i = 0; i < 8; i++) id[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16);
  return frame(0x01, id, serial);
}

/** The flags word for a position: course, validity, ignition, and the two hemisphere bits. */
export function gpsFlags(lat, lon, course) {
  let flags = (course & 0x3ff) | (1 << 12); // valid fix
  flags |= 3 << 14; // ignition on
  if (lat >= 0) flags |= 1 << 10;
  if (lon < 0) flags |= 1 << 11;
  return flags;
}

/** One GPS frame (0x12): time, satellites, position, speed, flags, and the LBS block. */
export function gpsFrame({ when, lat, lon, kmh, course, serial }) {
  const time = Buffer.from([
    when.getUTCFullYear() - 2000,
    when.getUTCMonth() + 1,
    when.getUTCDate(),
    when.getUTCHours(),
    when.getUTCMinutes(),
    when.getUTCSeconds(),
  ]);
  const satellites = Buffer.from([0x09]);
  // The decoder divides by 60 and by 30000, so the wire value is degrees * 60 * 30000.
  const latRaw = u32(Math.round(Math.abs(lat) * 60 * 30000));
  const lonRaw = u32(Math.round(Math.abs(lon) * 60 * 30000));
  const speed = Buffer.from([Math.min(255, Math.max(0, Math.round(kmh)))]);
  const lbs = Buffer.alloc(8); // mcc 2, mnc 1, lac 2, cid 3: zeroes are a valid "no cell" reading
  const content = Buffer.concat([time, satellites, latRaw, lonRaw, speed, u16(gpsFlags(lat, lon, course)), lbs]);
  return frame(0x12, content, serial);
}

/**
 * The other half of the same contract: what Traccar's decoder makes of a 0x12 frame.
 *
 * Only the fields the identity depends on, and only the rules Traccar applies, so a test can prove a
 * frame decodes to the position it was built from in any quadrant.
 */
export function decodeGpsFrame(bytes) {
  const length = bytes[2];
  const protocol = bytes[3];
  if (protocol !== 0x12) throw new Error(`not a GPS frame: protocol ${protocol}`);
  const content = bytes.subarray(4, 3 + length - 2);
  let at = 0;
  const time = {
    year: 2000 + content[at++],
    month: content[at++],
    day: content[at++],
    hour: content[at++],
    minute: content[at++],
    second: content[at++],
  };
  const satellites = content[at++] & 0x0f;
  let lat = content.readUInt32BE(at) / 60 / 30000;
  at += 4;
  let lon = content.readUInt32BE(at) / 60 / 30000;
  at += 4;
  const kmh = content[at++];
  const flags = content.readUInt16BE(at);
  if (!(flags & (1 << 10))) lat = -lat;
  if (flags & (1 << 11)) lon = -lon;
  return { time, satellites, lat, lon, kmh, course: flags & 0x3ff, valid: Boolean(flags & (1 << 12)) };
}

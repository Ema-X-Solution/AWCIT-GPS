#!/usr/bin/env node
/**
 * The three device frames this lab needs, for a time you name.
 *
 *   node deploy/lab/frames.mjs --imei 351564056291499 --gt06-imei 864717003283581 \
 *        --teltonika-imei 869000000000555 --at 2026-12-17T02:40:00Z --lat 31.2001 --lon 29.9187 \
 *        --speed 48 --heading 92 --battery 66 --json
 *
 * Why a generator and not three copied hex strings: a copied frame carries the date it was recorded
 * with, and a lab that proves "the map shows this position" with a frame dated 1980 proves nothing
 * about today. The GL200 frame is the official GTFRI sample from Traccar's own decoder test, with the
 * device time and the send time replaced. The GT06 frame is the official Traccar test frame with its
 * date/time bytes replaced (bytes 4..9); Traccar's GT06 decoder reads that field and does not verify
 * the trailing checksum for this message type, which the lab run confirms by decoding the result. The
 * Teltonika packet is Codec 8 with one record, CRC-16/IBM over the data field as our listener checks it.
 */

/** The official GL200 GTFRI sample from Traccar v6.18.1 `Gl200TextProtocolDecoderTest`. */
const GL200 = (imei, at, { lat, lon, speed, heading, battery }) =>
  `+RESP:GTFRI,423037,${imei},,0,1,1,0,1,0,${speed.toFixed(1)},${heading},20.0,` +
  `${lon.toFixed(6)},${lat.toFixed(6)},${stamp(at)},234,15,008b,6E02,21,,${battery},${stamp(at)},032C$`;

/**
 * A GT06 GPS+LBS frame (0x12) built from the decoder's own field order, not copied.
 *
 * The official sample in Traccar's test is an 0x28 LBS-multiple frame whose length field is five
 * bytes short of its own contents, and Traccar's test asserts nothing about its time - so a copied
 * sample cannot carry "today". This one is 0x12: date and time first, then the GPS block, then one
 * LBS cell, with the length counting protocol through checksum and the checksum being the two-byte
 * sum GT06 devices send.
 */
const gt06Frame = (at, { lat, lon, speed, heading }) => {
  const date = [at.getUTCFullYear() - 2000, at.getUTCMonth() + 1, at.getUTCDate(), at.getUTCHours(), at.getUTCMinutes(), at.getUTCSeconds()];
  const latRaw = Math.round(Math.abs(lat) * 60 * 30000);
  const lonRaw = Math.round(Math.abs(lon) * 60 * 30000);
  // Bit 10 set means a positive latitude, bit 11 set a negative longitude, bit 12 a valid fix.
  const flags = (heading & 0x3ff) | (lat >= 0 ? 0x400 : 0) | (lon < 0 ? 0x800 : 0) | 0x1000;
  // No length byte before the GPS block and none before the cell: Traccar's decoder calls
  // decodeGps(..., hasLength=false) and decodeLbs(..., hasLength=false) for a 0x12 frame.
  const lbs = [0x02, 0x5a, 0x01, 0x04, 0xd2, 0x00, 0xdd, 0xd5]; // one cell: mcc 602, mnc 1, lac 1234, cid 56789
  const body = [
    0x12,
    ...date,
    9,
    (latRaw >>> 24) & 0xff, (latRaw >>> 16) & 0xff, (latRaw >>> 8) & 0xff, latRaw & 0xff,
    (lonRaw >>> 24) & 0xff, (lonRaw >>> 16) & 0xff, (lonRaw >>> 8) & 0xff, lonRaw & 0xff,
    Math.round(speed),
    (flags >>> 8) & 0xff, flags & 0xff,
    ...lbs,
    0x00, 0x01,
  ];
  const length = body.length + 2; // protocol through checksum
  // GT06 signs a frame with CRC-16/X25 over the length byte through the serial number - not the byte
  // sum it is often described as. Traccar does not verify it on the way in, so a wrong checksum still
  // decodes there and only a real device would reject it; the reference is the login frame in
  // Traccar's own test, whose 3F04 this function reproduces.
  const crc = crc16X25(Buffer.from([length, ...body]));
  return Buffer.from([0x78, 0x78, length, ...body, (crc >>> 8) & 0xff, crc & 0xff, 0x0d, 0x0a]);
};

/** The official GT06 login frame from the same test; its terminal id is 864717003283581. */
const GT06_LOGIN = Buffer.from('78780D01086471700328358100093F040D0A', 'hex');

/** CRC-16/X25, the checksum a GT06 frame carries. */
const crc16X25 = (buf) => {
  let crc = 0xffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) crc = crc & 1 ? (crc >> 1) ^ 0x8408 : crc >> 1;
  }
  return (~crc) & 0xffff;
};

/**
 * GPS103 (Coban), a text protocol. The fields are the official sample's order:
 * `imei:<id>,<event>,<ddmmyyhhmmss>,,<F|L>,<hhmmss.mmm>,<A|V>,<lat ddmm.mmmmm>,<N|S>,<lon dddmm.mmmmm>,<E|W>,<knots>,<course>;`
 */
const gps103Frame = (imei, at, { lat, lon, speed, heading }) => {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  // YYMMDDhhmmss, in that order: the decoder reads year, month, day (Gps103ProtocolDecoder,
  // `setDate(parser.nextInt(0), parser.nextInt(0), parser.nextInt(0))`). Writing ddmmyy made a
  // "17 December 2026" frame land as 26 December 2017 in the lab.
  const date = `${p(at.getUTCFullYear() % 100)}${p(at.getUTCMonth() + 1)}${p(at.getUTCDate())}${p(at.getUTCHours())}${p(at.getUTCMinutes())}${p(at.getUTCSeconds())}`;
  const time = `${p(at.getUTCHours())}${p(at.getUTCMinutes())}${p(at.getUTCSeconds())}.000`;
  const dm = (value, degWidth) => {
    const abs = Math.abs(value);
    const degrees = Math.floor(abs);
    const minutes = (abs - degrees) * 60;
    return `${String(degrees).padStart(degWidth, '0')}${minutes.toFixed(5).padStart(8, '0')}`;
  };
  // The frame carries knots; the product stores km/h.
  const knots = (speed / 1.852).toFixed(2);
  return `imei:${imei},tracker,${date},,F,${time},A,${dm(lat, 2)},${lat >= 0 ? 'N' : 'S'},` +
    `${dm(lon, 3)},${lon >= 0 ? 'E' : 'W'},${knots},${heading.toFixed(1)};`;
};

/**
 * GL100 (Queclink), text. The official sample's order:
 * `+RESP:GTRTL,<imei>,1,0,0,0,<hdop>,0,<alt>,<course>,<lat>,<lon>,<yyyymmddhhmmss>,...`
 */
const gl100Frame = (imei, at, { lat, lon, speed, heading }) => {
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${at.getUTCFullYear()}${p(at.getUTCMonth() + 1)}${p(at.getUTCDate())}${p(at.getUTCHours())}${p(at.getUTCMinutes())}${p(at.getUTCSeconds())}`;
  // Order and units per Gl100ProtocolDecoder: the GPS block is `<speed in knots>,<course>,<altitude>,
  // <fix>,<longitude>,<latitude>,<time>`, longitude before latitude. The TCP listener reads frames with
  // `CharacterDelimiterFrameDecoder(MAX_FRAME_LENGTH, '\0')`, so the frame is terminated by a NUL byte -
  // without it the socket accepts the bytes and no position is ever decoded, which is exactly what the
  // first attempt produced.
  const knots = (speed / 1.852).toFixed(1);
  const frame = `+RESP:GTRTL,${imei},1,0,0,0,${knots},${Math.round(heading)},20.0,1,` +
    `${lon.toFixed(6)},${lat.toFixed(6)},${stamp},0639,0002,08DF,1F5E,00,095,0101050105,4470`;
  return Buffer.concat([Buffer.from(frame, 'ascii'), Buffer.from([0x00])]);
};

/**
 * Xexun, text: a GPRMC sentence whose trailing field names the device.
 * `GPRMC,<hhmmss.sss>,A,<lat ddmm.mmmm>,N,<lon dddmm.mmmm>,E,<knots>,<course>,<ddmmyy>,...*<checksum>,F,,imei:<id>,`
 */
const xexunFrame = (imei, at, { lat, lon, speed, heading }) => {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const time = `${p(at.getUTCHours())}${p(at.getUTCMinutes())}${p(at.getUTCSeconds())}.000`;
  const date = `${p(at.getUTCDate())}${p(at.getUTCMonth() + 1)}${p(at.getUTCFullYear() % 100)}`;
  const dm = (value, degWidth) => {
    const abs = Math.abs(value);
    const degrees = Math.floor(abs);
    return `${String(degrees).padStart(degWidth, '0')}${((abs - degrees) * 60).toFixed(4).padStart(7, '0')}`;
  };
  const knots = (speed / 1.852).toFixed(2);
  const body = `GPRMC,${time},A,${dm(lat, 2)},${lat >= 0 ? 'N' : 'S'},${dm(lon, 3)},${lon >= 0 ? 'E' : 'W'},` +
    `${knots},${heading.toFixed(2)},${date},00,0000.0,A`;
  // The sentence carries a NMEA checksum of its own; it is computed rather than copied.
  let sum = 0;
  for (const ch of body) sum ^= ch.charCodeAt(0);
  return `${body}*${sum.toString(16).toUpperCase().padStart(2, '0')},F,,imei:${imei},`;
};

const crc16Ibm = (buf) => {
  let crc = 0;
  for (const byte of buf) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
  }
  return crc;
};
const put = (value, size) => {
  const b = Buffer.alloc(size);
  b.writeUIntBE(value, 0, size);
  return b;
};
const teltonikaLogin = (imei) => Buffer.concat([Buffer.from([0, 15]), Buffer.from(imei, 'ascii')]);
const teltonikaPacket = (at, { lat, lon, speed, heading }) => {
  const ts = Buffer.alloc(8);
  ts.writeBigUInt64BE(BigInt(at.getTime()));
  const coord = (v) => {
    const b = Buffer.alloc(4);
    b.writeInt32BE(Math.round(v * 1e7));
    return b;
  };
  // Codec 8, one record: the layout the listener's own tests build, so this packet is checked by the
  // same parser the product runs. IO: one byte per id on the first list, two per id on the second.
  const io1 = [[239, 1], [113, 85]];
  const io2 = [[66, 12345], [67, 4100]];
  const parts = [
    Buffer.from([0x08, 1]),
    ts,
    Buffer.from([1]),
    coord(lon),
    coord(lat),
    put(10, 2),
    put(heading, 2),
    Buffer.from([9]),
    put(Math.round(speed), 2),
    put(0, 1),
    put(io1.length + io2.length, 1),
    put(io1.length, 1),
  ];
  for (const [id, value] of io1) parts.push(put(id, 1), put(value, 1));
  parts.push(put(io2.length, 1));
  for (const [id, value] of io2) parts.push(put(id, 1), put(value, 2));
  parts.push(put(0, 1), put(0, 1), Buffer.from([1]));
  const data = Buffer.concat(parts);
  return Buffer.concat([Buffer.alloc(4), put(data.length, 4), data, put(crc16Ibm(data), 4)]);
};

/** `YYYYMMDDhhmmss` in UTC, the way the GL200 frame carries its device time. */
function stamp(at) {
  const p = (n) => String(n).padStart(2, '0');
  return (
    at.getUTCFullYear() + p(at.getUTCMonth() + 1) + p(at.getUTCDate()) +
    p(at.getUTCHours()) + p(at.getUTCMinutes()) + p(at.getUTCSeconds())
  );
}

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const at = new Date(arg('at', new Date().toISOString().replace(/\.\d+Z$/, 'Z')));
const shape = {
  lat: Number(arg('lat', '31.2001')),
  lon: Number(arg('lon', '29.9187')),
  speed: Number(arg('speed', '48')),
  heading: Number(arg('heading', '92')),
  battery: Number(arg('battery', '66')),
};
const out = {
  at: at.toISOString(),
  gl200: { imei: arg('imei', '351564056291499'), frame: GL200(arg('imei', '351564056291499'), at, shape) },
  gps103: { imei: arg('gps103-imei', '869000000000777'), frame: gps103Frame(arg('gps103-imei', '869000000000777'), at, shape) },
  gl100: { imei: arg('gl100-imei', '359464032011616'), frame: gl100Frame(arg('gl100-imei', '359464032011616'), at, shape).toString('base64'), hex: gl100Frame(arg('gl100-imei', '359464032011616'), at, shape).toString('hex') },
  xexun: { imei: arg('xexun-imei', '351525018007873'), frame: xexunFrame(arg('xexun-imei', '351525018007873'), at, shape) },
  gt06: {
    imei: arg('gt06-imei', '864717003283581'),
    login: GT06_LOGIN.toString('base64'),
    location: gt06Frame(at, shape).toString('base64'),
    locationHex: gt06Frame(at, shape).toString('hex'),
  },
  teltonika: {
    imei: arg('teltonika-imei', '869000000000555'),
    login: teltonikaLogin(arg('teltonika-imei', '869000000000555')).toString('base64'),
    packet: teltonikaPacket(at, shape).toString('base64'),
  },
};
if (args.includes('--json')) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`# at ${out.at}`);
  console.log(`gl200      ${out.gl200.frame}`);
  console.log(`gps103     ${out.gps103.frame}`);
  console.log(`gl100      ${out.gl100.hex}`);
  console.log(`xexun      ${out.xexun.frame}`);
  console.log(`gt06       login ${out.gt06.login}  location ${out.gt06.location}`);
  console.log(`teltonika  login ${out.teltonika.login}  packet ${out.teltonika.packet}`);
}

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

/** The official GT06 GPS+LBS frame from Traccar v6.18.1 `Gt06ProtocolDecoderTest`, re-dated. */
const GT06_LOCATION = Buffer.from(
  '787822281a0b06173b2602e00227db9c553127db9c561a27db9c571627dbf5ec0e000000000000020dc80d0a',
  'hex',
);
const gt06Location = (at) => {
  const frame = Buffer.from(GT06_LOCATION);
  frame[4] = at.getUTCFullYear() - 2000;
  frame[5] = at.getUTCMonth() + 1;
  frame[6] = at.getUTCDate();
  frame[7] = at.getUTCHours();
  frame[8] = at.getUTCMinutes();
  frame[9] = at.getUTCSeconds();
  return frame;
};
/** The official GT06 login frame from the same test; its terminal id is 864717003283581. */
const GT06_LOGIN = Buffer.from('78780D01086471700328358100093F040D0A', 'hex');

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
const teltonikaPacket = (at, { lat, lon, speed }) => {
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
    put(90, 2),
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
  gt06: { imei: arg('gt06-imei', '864717003283581'), login: GT06_LOGIN.toString('base64'), location: gt06Location(at).toString('base64') },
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
  console.log(`gt06       login ${out.gt06.login}  location ${out.gt06.location}`);
  console.log(`teltonika  login ${out.teltonika.login}  packet ${out.teltonika.packet}`);
}

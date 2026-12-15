// A GT06 (Concox) tracker on the wire, for the acceptance run against a real Traccar.
//
// Written from Traccar 6.18.1's own decoder (Gt06ProtocolDecoder.decodeGps, reached for message 0x12
// through the three-argument overload, which sets hasLength=false, hasSatellites=true, hasSpeed=true,
// longSpeed=false, swapFlags=false) and its frame decoder (78 78, one length byte, payload, 0d 0a, with
// the length counting protocol+content+serial+crc). Nothing here is guessed from a blog post: the byte
// order below is the order that decoder reads.
//
//   0x01 login : 8 bytes IMEI as BCD with a leading 0 nibble, 2 bytes serial
//   0x12 gps   : 6 bytes date/time (binary, year - 2000), 1 byte satellites,
//                4 bytes latitude, 4 bytes longitude, 1 byte speed km/h, 2 bytes flags, 8 bytes LBS
//                flags: bits 0-9 course, bit 10 south, bit 11 west, bit 12 valid, bits 14-15 ignition
//
// Usage:
//   node scripts/loadtest/gt06-simulator.mjs --host HOST --port 5023 --imei 869000000000555 \
//     --interval 10 --duration 240 --samples /tmp/gt06.jsonl --report /tmp/gt06.json
//   --reconnect-every 45   drop the socket and log in again on that cadence
//   --resend N             send each record N times (the resend case)
//   --fixed-ts ISO         send every record with this fix time (the same-timestamp case)
//   --start-offset S       start the route S seconds in the past, so both devices can share instants
import net from 'node:net';
import { gpsFrame, loginFrame } from './gt06-frames.mjs';
import { writeFileSync, createWriteStream } from 'node:fs';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const v = process.argv[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
}

const host = String(arg('host', '127.0.0.1'));
const port = Number(arg('port', 5023));
const imei = String(arg('imei', '869000000000555'));
const intervalS = Number(arg('interval', 10));
const durationS = Number(arg('duration', 60));
const reconnectEveryS = Number(arg('reconnect-every', 0));
const resend = Number(arg('resend', 1));
const fixedTs = arg('fixed-ts', null);
const startOffsetS = Number(arg('start-offset', 0));
const debug = arg('debug', false) === true || arg('debug', false) === '1';
const reportPath = arg('report', null);
const samplesPath = arg('samples', null);
const startLat = Number(arg('lat', 24.75));
const startLon = Number(arg('lon', 46.63));
const speedKmh = Number(arg('speed', 42));

const samples = createWriteStream(samplesPath ?? '/dev/null', { flags: 'a' });
const summary = {
  protocol: 'gt06',
  imei,
  host,
  port,
  intervalSeconds: intervalS,
  durationSeconds: durationS,
  reconnectEverySeconds: reconnectEveryS,
  resend,
  sent: 0,
  acked: 0,
  logins: 0,
  loginAnswers: 0,
  reconnects: 0,
  errors: 0,
  ackLatencyMs: [],
};

let serial = 1;
let socket = null;
let pending = new Map(); // serial -> sentAt
let stopped = false;
let sinceConnect = 0;

function connect() {
  return new Promise((resolve) => {
    socket = new net.Socket();
    let buffer = Buffer.alloc(0);
    socket.on('connect', () => {
      summary.logins++;
      sinceConnect = 0;
      const login = loginFrame(imei, serial++);
      if (debug) process.stderr.write(`send login ${login.toString('hex')}\n`);
      socket.write(login);
      resolve();
    });
    socket.on('data', (chunk) => {
      if (debug) process.stderr.write(`recv ${chunk.toString('hex')}\n`);
      buffer = Buffer.concat([buffer, chunk]);
      // Frames: 78 78 <len> ... 0d 0a. Walk them out of the stream rather than assuming one per read.
      for (;;) {
        if (buffer.length < 3) return;
        const at = buffer.indexOf(Buffer.from([0x78, 0x78]));
        if (at === -1) return;
        if (buffer.length < at + 3) return;
        const length = buffer[at + 2];
        // 2 start bytes + 1 length byte + the counted bytes + 2 stop bytes (0d 0a).
        const total = 5 + length;
        if (buffer.length < at + total) return;
        const one = buffer.subarray(at, at + total);
        buffer = buffer.subarray(at + total);
        const protocol = one[3];
        const answerSerial = one.readUInt16BE(4);
        if (protocol === 0x01) {
          // The answer carries the serial it is answering and nothing else: its arrival is the
          // acceptance. A refusal is Traccar closing the socket instead, which shows up as no answer.
          summary.loginAnswers++;
          continue;
        }
        const sentAt = pending.get(answerSerial);
        if (sentAt !== undefined) {
          pending.delete(answerSerial);
          summary.acked++;
          summary.ackLatencyMs.push(Date.now() - sentAt);
        }
      }
    });
    socket.on('error', () => {
      summary.errors++;
    });
    socket.on('close', () => resolve());
    socket.connect(port, host);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  await connect();
  const started = Date.now();
  let step = 0;
  while (!stopped && (Date.now() - started) / 1000 < durationS) {
    if (reconnectEveryS > 0 && sinceConnect >= reconnectEveryS) {
      summary.reconnects++;
      socket.destroy();
      await sleep(1500);
      await connect();
    }
    const when = fixedTs ? new Date(String(fixedTs)) : new Date();
    // A short route so consecutive fixes are not identical points.
    const lat = Number((startLat + step * 0.0002).toFixed(7));
    const lon = Number((startLon + step * 0.0002).toFixed(7));
    const course = (45 + step) % 360;
    for (let copy = 0; copy < Math.max(1, resend); copy++) {
      const s = serial++;
      const bytes = gpsFrame({ when, lat, lon, kmh: speedKmh, course, serial: s });
      pending.set(s, Date.now());
      if (debug) process.stderr.write(`send gps ${bytes.toString('hex')}\n`);
      if (socket.writable) socket.write(bytes);
      summary.sent++;
      samples.write(
        `${JSON.stringify({ imei, ts: when.getTime(), lat, lon, kmh: speedKmh, heading: course, copy })}\n`,
      );
    }
    step++;
    const wait = intervalS * 1000;
    const until = Date.now() + wait;
    while (Date.now() < until && !stopped) {
      await sleep(200);
      sinceConnect += 0.2;
    }
  }
  if (socket) socket.destroy();
  summary.ackLatencyMs.sort((a, b) => a - b);
  const lat = summary.ackLatencyMs;
  summary.ackLatency = {
    count: lat.length,
    p50: lat.length ? lat[Math.floor(lat.length * 0.5)] : null,
    p95: lat.length ? lat[Math.floor(lat.length * 0.95)] : null,
    max: lat.length ? lat[lat.length - 1] : null,
  };
  delete summary.ackLatencyMs;
  samples.end(() => {
    if (reportPath) writeFileSync(String(reportPath), JSON.stringify(summary, null, 2));
    process.stdout.write(`${JSON.stringify(summary)}\n`);
  });
}

process.on('SIGTERM', () => {
  stopped = true;
});

void main();

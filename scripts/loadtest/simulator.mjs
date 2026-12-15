// Many fake FMB920 trackers at once, for the device-layer load tests.
//
// Each device opens its own TCP connection, logs in with its IMEI, and then sends one Codec 8E AVL
// record per interval, moving along a small route. That is what a real fleet does, so what it costs
// Traccar and the ingest path is what a real fleet costs them.
//
// Usage:
//   node scripts/loadtest/simulator.mjs --devices 100 --interval 30 --duration 60 --port 15027
//   node scripts/loadtest/simulator.mjs --devices 100 --interval 30 --buffered 30 --port 15027
//
// --buffered N keeps each device offline for the first N seconds, then connects and sends the
// records it "stored while offline" in one burst: the thundering-herd case after a network outage.
//
// Writes a summary JSON to --report and, with --samples, one JSON line per sent record: the device,
// the fix time, the position and the speed it actually put on the wire. That is enough for the
// comparison to match the three legs - what the device sent, what Traccar holds, what we stored - by
// identity, instead of subtracting one count from another.
import net from 'node:net';
import { createAckReader } from './teltonika-ack.mjs';
import { writeFileSync, createWriteStream } from 'node:fs';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const v = process.argv[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
}

const intervalS = Number(arg('interval', 30));
const durationS = Number(arg('duration', 60));
const host = String(arg('host', '127.0.0.1'));
const port = Number(arg('port', 15027));
const imeiPrefix = String(arg('imei-prefix', '86000000000'));
// An explicit list, for an acceptance run that must use the identifiers already registered rather
// than a synthetic fleet: --imeis 869000000000123,869000000000124
const imeisArg = arg('imeis', null);
const imeis = imeisArg ? String(imeisArg).split(',').map((v) => v.trim()).filter(Boolean) : null;
const devices = Number(arg('devices', imeis ? imeis.length : 10));
const bufferedS = Number(arg('buffered', 0));
const reportPath = arg('report', null);
const samplesPath = arg('samples', null);
const startLat = Number(arg('lat', 24.7136));
const startLon = Number(arg('lon', 46.6753));
const speedKmh = Number(arg('speed', 60));
// The satellite count the packet carries. Defined once so the samples cannot claim a different fix
// from the one the device actually put on the wire.
const SATS = 9;

function crc16(buf) {
  let crc = 0;
  for (const b of buf) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc & 0xffff;
}

const w = (v, n) => {
  const b = Buffer.alloc(n);
  b.writeUIntBE(v, 0, n);
  return b;
};

/** One Codec 8 Extended packet holding `records` (each {ts, lat, lon, speed}).
 * Byte layout copied from scripts/simulate.mjs, which is known to be accepted by a real FMB920 and
 * by Traccar's decoder: one-byte IO group for ignition/battery level, two-byte group for voltages,
 * then the empty four- and eight-byte groups and the record count. */
function buildPacket(records) {
  const parts = [Buffer.from([0x8e, records.length])];
  for (const rec of records) {
    const ts = Buffer.alloc(8);
    ts.writeBigUInt64BE(BigInt(rec.ts));
    const c = (v) => {
      const b = Buffer.alloc(4);
      b.writeInt32BE(Math.round(v * 1e7));
      return b;
    };
    parts.push(
      ts,
      Buffer.from([1]),
      c(rec.lon),
      c(rec.lat),
      w(10, 2),
      w(rec.heading ?? 45, 2),
      Buffer.from([SATS]),
      w(Math.round(rec.speed), 2),
      w(0, 2),
      w(4, 2),
      w(2, 2),
      w(239, 2),
      w(rec.speed > 3 ? 1 : 0, 1),
      w(113, 2),
      w(85, 1),
      w(2, 2),
      w(66, 2),
      w(12400, 2),
      w(67, 2),
      w(4100, 2),
      w(0, 2),
      w(0, 2),
      w(0, 2),
    );
  }
  parts.push(Buffer.from([records.length]));
  const data = Buffer.concat(parts);
  return Buffer.concat([Buffer.alloc(4), w(data.length, 4), data, w(crc16(data), 4)]);
}

const stats = { devices, sent: 0, acked: 0, ackFrames: 0, unexpectedAckBytes: 0, loginRefused: 0, reconnects: 0, connectFailures: 0, errors: [], acks: [] };
const samples = createWriteStream(samplesPath ?? '/dev/null', { flags: 'a' });
// The sensor values this simulator puts on the wire, in the names our own decoder uses. Logged with
// every record so the comparison can match the device leg by content, not only by timestamp: these
// are the values Traccar decodes from the packet and our forward path maps into these fields.
const SENT_ATTRS = {
  ignition: true,
  movement: true,
  batteryLevelPct: 85,
  externalVoltageMv: 12400,
  batteryVoltageMv: 4100,
};
const startedAt = Date.now();
const endsAt = startedAt + durationS * 1000;
const sockets = new Set();

function imeiFor(index) {
  if (imeis) return imeis[index];
  const tail = String(index + 1).padStart(4, '0');
  return `${imeiPrefix}${tail}`;
}

/** One device: connect, log in, send a record every interval until the run ends. */
function startDevice(index) {
  const imei = imeiFor(index);
  let lat = startLat + (index % 20) * 0.002;
  let lon = startLon + Math.floor(index / 20) * 0.002;
  let heading = (index * 37) % 360;
  let loggedIn = false;
  let pending = [];
  let timer = null;

  const socket = net.connect(port, host);
  sockets.add(socket);
  socket.setNoDelay(true);
  socket.on('connect', () => {
    socket.write(Buffer.concat([Buffer.from([0, 15]), Buffer.from(imei, 'ascii')]));
  });
  const ackReader = createAckReader();
  socket.on('data', (d) => {
    if (stats.acks.length < 5) stats.acks.push(d.toString('hex'));
    const seen = ackReader.push(d);
    if (seen.refused) {
      stats.loginRefused++;
      socket.destroy();
      return;
    }
    if (seen.login) {
      loggedIn = true;
      // Buffered mode: the device was "offline" and stored its records; it sends them at once.
      if (bufferedS > 0) {
        const now = Date.now();
        for (let t = now - bufferedS * 1000; t < now; t += intervalS * 1000) {
          pending.push({ ts: t, lat, lon, speed: speedKmh, heading });
          samples.write(`${JSON.stringify({ imei, ts: t, lat: Number(lat.toFixed(7)), lon: Number(lon.toFixed(7)), kmh: speedKmh, heading, sats: SATS, attrs: SENT_ATTRS })}\n`);
          stats.sent++;
        }
        sendPending();
      }
      timer = setInterval(() => {
        const step = (speedKmh / 3.6) * intervalS;
        heading = (heading + 5) % 360;
        lat += (step * Math.cos((heading * Math.PI) / 180)) / 111320;
        lon += (step * Math.sin((heading * Math.PI) / 180)) / (111320 * Math.cos((lat * Math.PI) / 180));
        const now = Date.now();
        pending.push({ ts: now, lat, lon, speed: speedKmh, heading });
        samples.write(`${JSON.stringify({ imei, ts: now, lat: Number(lat.toFixed(7)), lon: Number(lon.toFixed(7)), kmh: speedKmh, heading, sats: SATS, attrs: SENT_ATTRS })}\n`);
        stats.sent++;
        sendPending();
      }, intervalS * 1000);
    }
    // Acknowledgements are read off the stream, not per data event: the login answer is one byte, an
    // ack is four, two acks can share a segment and one ack can be split across two.
    stats.acked += seen.acks;
    stats.ackFrames += seen.frames;
    stats.unexpectedAckBytes += seen.unexpected;
  });
  socket.on('close', () => {
    sockets.delete(socket);
    if (timer) clearInterval(timer);
    if (Date.now() < endsAt) {
      // A tracker reconnects after a drop; that is part of what the server has to survive.
      stats.reconnects++;
      setTimeout(() => startDevice(index), 1000 + Math.random() * 2000);
    }
  });
  socket.on('error', (err) => {
    stats.connectFailures++;
    if (stats.errors.length < 10) stats.errors.push(err.message);
  });

  function sendPending() {
    if (pending.length === 0) return;
    const batch = pending;
    pending = [];
    // Up to 10 records per packet, the way a tracker that was offline reports its buffer.
    for (let i = 0; i < batch.length; i += 10) {
      socket.write(buildPacket(batch.slice(i, i + 10)));
    }
  }
}

for (let i = 0; i < devices; i++) {
  // Staggered connects, so the fleet does not all log in inside the same millisecond unless the
  // test is about exactly that.
  setTimeout(() => startDevice(i), Math.floor((i / devices) * intervalS * 1000));
}

const stop = () => {
  for (const s of sockets) s.destroy();
  const summary = {
    ...stats,
    durationS: Math.round((Date.now() - startedAt) / 1000),
    intervalS,
    bufferedS,
    devices,
    sentPerSecond: Number((stats.sent / Math.max(1, (Date.now() - startedAt) / 1000)).toFixed(2)),
  };
  samples.end(() => {
    if (reportPath) writeFileSync(reportPath, JSON.stringify(summary, null, 2));
    process.stdout.write(`${JSON.stringify(summary)}\n`);
    process.exit(0);
  });
};

setTimeout(stop, durationS * 1000);
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

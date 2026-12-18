#!/usr/bin/env node
/**
 * The concurrent load test: N devices, each on its own send rate, every frame accounted for.
 *
 *   node deploy/lab/load.mjs --devices 200 --interval-set 30,10,5 --duration 120
 *
 * Why a ledger and not a total: "3,728 sent, 3,072 stored" says nothing about where the difference
 * went. This run records, per device, every frame it sent and the second it carried, so each gap can
 * be attributed - a frame that never left, a frame Traccar refused, or a frame our pipeline stored
 * once because two sends carried the same second and therefore the same fingerprint. A duplicate is
 * a claim that needs the two sends behind it, and this is where they are written down.
 *
 * The run has three phases, and the second one is the one that is easy to skip:
 *
 *   1. register  - vehicles and devices through the API, exactly as the app does;
 *   2. link      - poll until every device has a Traccar id, because a device Traccar has not been
 *                  told about cannot store a position, and a load test that starts before linking
 *                  finishes measures the linker, not the fleet;
 *   3. send      - one timer per device at its own interval, with a per-second ledger.
 *
 * It runs inside the lab network (`docker exec gl200-lab-api-1 node /tmp/load.mjs`), where `api` and
 * `traccar` resolve. Nothing here talks to production.
 */
import net from 'node:net';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs';
import { connect, deliver, percentile } from './socket-probe.mjs';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

/**
 * How each protocol acknowledges a position, so "bytes came back" is not read as "the gateway took it".
 *
 * The shapes are the decoders' own (Traccar 6.18.1):
 *   - Tk103ProtocolDecoder answers a position command BP05 with `AP05` and a handshake BP00 with
 *     `AP01HSO`, so a login ack is recognised and kept apart from a position ack;
 *   - TotemProtocolDecoder answers a `$$0...` frame with `$$0014AA` + the frame's own last four
 *     identifier characters + an XOR checksum, and any other frame with `ACK OK` - a matcher looking
 *     for the word "ACK" rejects the first kind, which is the reply the lab actually receives;
 *   - GT06 answers with a 0x7878 frame carrying the serial number of the message it received.
 *
 * A protocol that never acknowledges a position (gps103, gl100, gl200, t55, xexun, meiligao) has no
 * matcher at all: its outcome is ackTimeout, which is expected, and delivery is judged by stored rows.
 */
const ACK = {
  tk103: (sent) => (reply) => {
    const text = reply.toString('latin1');
    if (!text.startsWith('(')) return 'other';
    if (text.includes('AP05')) return 'ack';
    if (text.includes('AP01')) return 'login';
    return 'other';
  },
  // Totem answers `$$0014AA` + the frame's last four identifier characters + a two-hex XOR of
  // everything before it (TotemProtocolDecoder builds exactly that). Checking the prefix and the
  // identifier alone accepts a reply whose checksum is wrong, which is the one field that proves the
  // gateway understood this frame rather than any frame.
  totem: (sent) => (reply) => {
    const text = reply.toString('latin1');
    if (text.startsWith('$$0014AA')) {
      const body = text.slice(0, 12);
      const checksum = text.slice(12, 14).toUpperCase();
      let xor = 0;
      for (const ch of body) xor ^= ch.charCodeAt(0);
      const expected = xor.toString(16).toUpperCase().padStart(2, '0');
      const identifier = sent.toString('latin1').slice(-6, -2);
      return body.endsWith(identifier) && checksum === expected ? 'ack' : 'other';
    }
    if (text.startsWith('ACK')) return 'ack';
    return 'other';
  },
  gt06: (sent) => (reply) => {
    if (reply.length >= 4 && reply[0] === 0x78 && reply[1] === 0x78) {
      const serial = sent.length >= 12 ? sent.readUInt16BE(12) : null;
      return serial !== null && reply.length >= 8 && reply.readUInt16BE(6) === serial ? 'ack' : 'other';
    }
    return 'other';
  },
};

const API = arg('api', 'http://api:4000/api');
const DEVICES = Number(arg('devices', '200'));
const INTERVALS = arg('interval-set', '').split(',').filter(Boolean).map(Number);
// One rate per round is the acceptance shape: 30 s, then 10 s, then 5 s, each measured on its own,
// because a mixed set cannot say which rate the server struggled at.
const SINGLE = arg('interval', '');
const RATE = SINGLE ? [Number(SINGLE)] : INTERVALS.length ? INTERVALS : [30];
const MODE = arg('mode', 'per-frame');
const RECONNECT = args.includes('--reconnect');
const DURATION_S = Number(arg('duration', '120'));
const LINK_DEADLINE_S = Number(arg('link-deadline', '300'));
// A second run of the same size needs its own identifiers, or every create answers 'already exists'.
const BASE = Number(arg('base', '0'));
const EMAIL = arg('email', 'lab-admin@awcit.test');
const PASSWORD = arg('password', 'lab-only-password');
const REPORT = arg('report', '/tmp/load-report.json');
// The per-frame ledger Amr asked for: one line per frame, so a round can be reconciled frame by frame
// instead of subtracting one total from another. The identifiers that only the databases hold
// (traccar_position_id, awcit position id, fingerprint) are filled in by the enrichment pass that
// reads this file and the two databases; the tool itself never guesses them.
const LEDGER_PATH = arg('ledger', '');
const RUN_ID = arg('run-id', `run-${new Date().toISOString().replace(/[:.]/g, '-')}`);
const ledgerStream = LEDGER_PATH ? createWriteStream(LEDGER_PATH, { flags: 'w' }) : null;
const frameSeq = new Map();
// A socket number per connection, so a ledger line can be traced to the connection it went out on:
// two frames for the same device on different sockets are two facts, not one repeated.
const socketIds = new WeakMap();
let nextSocketId = 0;
const socketIdOf = (socket) => {
  if (!socket) return null;
  if (!socketIds.has(socket)) socketIds.set(socket, (nextSocketId += 1));
  return socketIds.get(socket);
};
const TRACCAR = arg('traccar', 'http://traccar:8082');
const TRACCAR_TOKEN = arg('traccar-token', process.env.TRACCAR_TOKEN ?? 'lab-service-token-not-used-anywhere-else');

/** The eight gateway protocols of this batch, each with its own identity shape and port. */
const PROTOCOLS = {
  gps103: { port: 5001, imei: (i) => `86900000${String(10000 + BASE + i)}` },
  // Twelve characters, always: Tk103ProtocolDecoder reads the device id as exactly twelve, so a
  // thirteenth digit shifts every field after it and the frame decodes as nothing. The previous
  // formula grew to thirteen once BASE + i crossed 9000, which is why one round in eight showed no
  // rows for this protocol and looked like a protocol fault.
  tk103: { port: 5002, idWidth: 12, imei: (i) => `0870${String(7500000 + BASE + i).padStart(8, '0')}` },
  gl100: { port: 5003, imei: (i) => `35946403${String(1000000 + BASE + i)}` },
  t55: { port: 5005, imei: (i) => `6Q51${String(100000000000 + BASE + i)}` },
  xexun: { port: 5006, imei: (i) => `35152502${String(1000000 + BASE + i)}` },
  totem: { port: 5007, imei: (i) => `86201003${String(1000000 + BASE + i)}` },
  enfora: { port: 5008, imei: (i) => `12345678${String(1000000 + BASE + i)}` },
  // Meiligao carries its id in seven bytes of BCD, so the decoder reads exactly fourteen digits and
  // nothing else: a fifteenth digit is not refused, it is dropped, and the frame then belongs to an id
  // no device has. Base 950000 pushed the id to fifteen digits and three devices stored nothing, which
  // looked like a persistent-connection fault until Traccar's log showed the truncated id.
  meiligao: { port: 5009, idWidth: 14, imei: (i) => `65789024${String((BASE + i) % 1000000).padStart(6, '0')}` },
};

let cookie = '';
async function call(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const raw of res.headers.getSetCookie()) {
    const [pair] = raw.split(';');
    const [key, value] = pair.split('=');
    if (key === 'awcit_session') cookie = cookie.replace(/awcit_session=[^;]*;?\s*/g, '') + `awcit_session=${value}; `;
    if (key === 'awcit_role') cookie = cookie.replace(/awcit_role=[^;]*;?\s*/g, '') + `awcit_role=${value}`;
  }
  const text = await res.text();
  try {
    return { status: res.status, json: JSON.parse(text) };
  } catch {
    return { status: res.status, json: text };
  }
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
const nmea = (body) => {
  let sum = 0;
  for (const ch of body) sum ^= ch.charCodeAt(0);
  return sum.toString(16).toUpperCase().padStart(2, '0');
};
const dm = (value, degWidth) => {
  const abs = Math.abs(value);
  const degrees = Math.floor(abs);
  return `${String(degrees).padStart(degWidth, '0')}${((abs - degrees) * 60).toFixed(4).padStart(7, '0')}`;
};

/**
 * One frame per protocol, stamped with the second it is sent in.
 *
 * The shapes are the ones `deploy/lab/frames.mjs` produces and the lab proved: five-character TK103
 * speed, T55's identity line before a dollar-prefixed GPRMC, Totem's sample with its stamp replaced
 * in place, Enfora's length prefix, and Meiligao in knots because its decoder does not convert.
 */
function frame(protocol, imei, at, shape) {
  const { lat, lon, speed, heading } = shape;
  const hh = pad(at.getUTCHours());
  const mm = pad(at.getUTCMinutes());
  const ss = pad(at.getUTCSeconds());
  const dd = pad(at.getUTCDate());
  const mo = pad(at.getUTCMonth() + 1);
  const yy = pad(at.getUTCFullYear() % 100);
  const ymd = `${at.getUTCFullYear()}${mo}${dd}${hh}${mm}${ss}`;
  const gBody = `GPRMC,${hh}${mm}${ss}.000,A,${dm(lat, 2)},N,${dm(lon, 3)},E,${(speed / 1.852).toFixed(2)},${heading.toFixed(2)},${dd}${mo}${yy}`;
  switch (protocol) {
    case 'gps103':
      return Buffer.from(
        `imei:${imei},tracker,${yy}${mo}${dd}${hh}${mm}${ss},,F,${hh}${mm}${ss}.000,A,${dm(lat, 2)},N,${dm(lon, 3)},E,${(speed / 1.852).toFixed(2)},${heading.toFixed(1)};`,
        'ascii');
    case 'tk103':
      return Buffer.from(
        `(${imei}BP05${yy}${mo}${dd}A${dm(lat, 2)}N${dm(lon, 3)}E${speed.toFixed(1).padStart(5, '0')}${hh}${mm}${ss}${heading.toFixed(2).padStart(6, '0')}000000000)`,
        'ascii');
    case 'gl100':
      return Buffer.concat([
        Buffer.from(`+RESP:GTRTL,${imei},1,0,0,0,${(speed / 1.852).toFixed(1)},${Math.round(heading)},20.0,1,${lon.toFixed(6)},${lat.toFixed(6)},${ymd},0639,0002,08DF,1F5E,00,095,0101050105,4470`, 'ascii'),
        Buffer.from([0]),
      ]);
    case 't55':
      return Buffer.from(`$PSIWMDID,${imei}*${nmea(`PSIWMDID,${imei}`)}\r\n$${gBody},,*${nmea(`${gBody},,`)}\r\n`, 'ascii');
    case 'xexun':
      return Buffer.from(`${gBody},00,0000.0,A*${nmea(`${gBody},00,0000.0,A`)},F,,imei:${imei},`, 'ascii');
    case 'totem':
      return Buffer.from(
        '$$0113AA862010037348253|588040001901220851494212000000753AE901655121700100000.800000002632.6084S02803.3289E29497E'
          .replace('862010037348253', imei)
          .replace('190122', `${yy}${mo}${dd}`)
          .replace('085149', `${hh}${mm}${ss}`),
        'latin1');
    case 'enfora': {
      const payload = ` 8 ${imei} 13 $GPRMC,${hh}${mm}${ss}.00,A,${dm(lat, 2)},N,${dm(lon, 3)},E,0.0,0.0,${dd}${mo}${yy},,,A*52\r\n`;
      const length = payload.length + 2;
      return Buffer.concat([Buffer.from([(length >> 8) & 0xff, length & 0xff]), Buffer.from(payload, 'latin1')]);
    }
    case 'meiligao': {
      const id = Buffer.from(imei, 'hex');
      const payload = Buffer.from(
        `${hh}${mm}${ss}.000,A,${dm(lat, 2)},N,${dm(lon, 3)},E,${(speed / 1.852).toFixed(2)},${heading.toFixed(2)},${dd}${mo}${yy},,*1C`,
        'ascii');
      const total = 2 + 2 + id.length + 2 + payload.length + 4;
      return Buffer.concat([
        Buffer.from([0x24, 0x24, (total >> 8) & 0xff, total & 0xff]),
        id,
        Buffer.from([0x99, 0x55]),
        payload,
        Buffer.from([0x00, 0x00, 0x0d, 0x0a]),
      ]);
    }
    default:
      throw new Error(`no frame builder for ${protocol}`);
  }
}

const shape = { lat: 31.2001, lon: 29.9187, speed: 44, heading: 132 };

async function main() {
  const phases = { startedAt: new Date().toISOString() };
  const login = await call('POST', '/auth/login', { email: EMAIL, password: PASSWORD });
  if (login.status >= 400) throw new Error(`login failed: ${login.status}`);

  // 1. register
  // The remainder is spread over the first protocols instead of dropped: a 50-device round used to
  // run 48 devices and a 100-device round 96, so the round was never the size it claimed.
  const names = Object.keys(PROTOCOLS);
  const perProtocol = Math.floor(DEVICES / names.length);
  const remainder = DEVICES % names.length;
  const devices = [];
  const registeredAt = Date.now();
  for (const [index, protocol] of names.entries()) {
    const spec = PROTOCOLS[protocol];
    const count = perProtocol + (index < remainder ? 1 : 0);
    for (let i = 0; i < count; i += 1) {
      const imei = spec.imei(i);
      // A round must never address a device under an id the server cannot read back: the frame would
      // be accepted at the socket and stored under nothing, which reads as a protocol fault later.
      if (spec.idWidth && imei.length !== spec.idWidth) {
        throw new Error(`${protocol} id ${imei} is ${imei.length} characters, the decoder reads ${spec.idWidth}: pick a smaller --base`);
      }
      const vehicle = await call('POST', '/vehicles', { name: `Load ${protocol} ${i}`, plate: `L${protocol.slice(0, 2).toUpperCase()}${pad(i, 3)}` });
      if (!vehicle.json?.id) throw new Error(`vehicle ${protocol} ${i}: ${vehicle.status}`);
      const device = await call('POST', '/devices', { imei, protocol, vehicleId: vehicle.json.id });
      if (!device.json?.id) throw new Error(`device ${imei}: ${device.status}`);
      devices.push({ protocol, imei, deviceId: device.json.id, interval: RATE[i % RATE.length] });
    }
  }
  phases.registeredAt = new Date().toISOString();
  phases.registeredMs = Date.now() - registeredAt;

  // 2. link: a device Traccar has not been told about cannot store anything, so the load waits for
  // every one of them to hold a Traccar id, and records when each one got it.
  const linkStarted = Date.now();
  const linkTimes = new Map();
  // Traccar's device list is the only honest signal that a device is linked, and on this lab version
  // the plain call answers 400 (java.lang.ArithmeticException: integer overflow), so the read asks
  // for every device the token can see and a failed read stays loud: waiting out the deadline and
  // reporting nothing is how a round looks like a pass.
  let linkReadFailure = null;
  const known = async () => {
    try {
      const res = await fetch(`${TRACCAR}/api/devices?all=true`, {
        headers: { authorization: `Bearer ${TRACCAR_TOKEN}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        linkReadFailure = `GET /api/devices?all=true -> HTTP ${res.status}: ${(await res.text()).slice(0, 120)}`;
        return null;
      }
      const list = await res.json();
      return new Set(list.map((d) => String(d.uniqueId)));
    } catch (err) {
      linkReadFailure = `GET /api/devices?all=true failed: ${err.name}: ${err.message}`;
      return null;
    }
  };
  while (Date.now() - linkStarted < LINK_DEADLINE_S * 1000) {
    const ids = await known();
    if (ids) {
      for (const device of devices) {
        if (!linkTimes.has(device.imei) && ids.has(device.imei)) linkTimes.set(device.imei, Date.now() - linkStarted);
      }
      if (linkTimes.size === devices.length) break;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  // Any unlinked device fails the round, whatever the reason: a round with 199 of 200 linked measures
  // 199 devices and reports 200.
  if (linkTimes.size < devices.length && !args.includes('--allow-unlinked')) {
    throw new Error(
      `linking could not be verified for ${devices.length - linkTimes.size} of ${devices.length} devices: ${linkReadFailure}. ` +
        'Pass --allow-unlinked only to measure registration, never to accept a load result.',
    );
  }
  phases.linkedAt = new Date().toISOString();
  phases.linkMs = Date.now() - linkStarted;

  // 3. send, with a per-device, per-second ledger.
  const ledger = new Map(devices.map((d) => [d.imei, []]));
  const stats = { attempted: 0, connectFailed: 0, writeCompleted: 0, ackReceived: 0, loginAck: 0, ackTimeout: 0, ackNotApplicable: 0, unexpectedReply: 0, socketClosed: 0, writeFailed: 0, reconnects: 0, pendingAtExit: 0, byCode: {}, connectMs: [], ackMs: [] };
  const inflight = new Set();
  const sockets = new Map();
  const persistent = MODE === 'persistent';

  if (persistent) {
    // One connection per device, opened up front: the fleet shape a real deployment has.
    const opened = await Promise.all(devices.map(async (device) => ({ device, result: await connect('traccar', PROTOCOLS[device.protocol].port) })));
    for (const { device, result } of opened) {
      if (result.socket) {
        sockets.set(device.imei, result.socket);
        stats.connectMs.push(result.connectMs);
      } else {
        stats.connectFailed += 1;
        stats.byCode[result.error] = (stats.byCode[result.error] ?? 0) + 1;
      }
    }
    phases.connectedAt = new Date().toISOString();
  }

  const tick = (device) => {
    const at = new Date();
    const buf = frame(device.protocol, device.imei, at, shape);
    const second = at.toISOString().slice(0, 19);
    stats.attempted += 1;
    const run = async () => {
      let socket = sockets.get(device.imei);
      // A persistent socket that has closed is reopened and counted as a reconnect, not written to.
      if (socket && (socket.destroyed || !socket.writable)) {
        stats.reconnects += 1;
        socket = undefined;
        sockets.delete(device.imei);
      }
      if (!socket) {
        const result = await connect('traccar', PROTOCOLS[device.protocol].port);
        if (!result.socket) {
          stats.connectFailed += 1;
          stats.byCode[result.error] = (stats.byCode[result.error] ?? 0) + 1;
          ledger.get(device.imei).push({ second, outcome: 'error', code: result.error });
          return;
        }
        stats.connectMs.push(result.connectMs);
        socket = result.socket;
        if (persistent) sockets.set(device.imei, socket);
      }
      const matcher = ACK[device.protocol];
      const result = await deliver(socket, buf, {
        ack: matcher ? matcher(buf) : undefined,
        expectNoReply: !matcher,
      });
      if (!persistent) socket.destroy();
      if (result.ackMs !== undefined) stats.ackMs.push(result.ackMs);
      if (result.writeCompleted) stats.writeCompleted += 1;
      if (result.outcome === 'ackReceived') stats.ackReceived += 1;
      else if (result.outcome === 'loginAck') stats.loginAck += 1;
      else if (result.outcome === 'bytesReceived' || result.outcome === 'unexpectedReply') stats.unexpectedReply += 1;
      else if (result.outcome === 'ackTimeout') stats.ackTimeout += 1;
      else if (result.outcome === 'noAckExpected') stats.ackNotApplicable += 1;
      else if (result.outcome === 'socketClosed') stats.socketClosed += 1;
      else {
        stats.writeFailed += 1;
        stats.byCode[result.code] = (stats.byCode[result.code] ?? 0) + 1;
      }
      const seq = (frameSeq.get(device.imei) ?? 0) + 1;
      frameSeq.set(device.imei, seq);
      if (ledgerStream) {
        ledgerStream.write(JSON.stringify({
          runId: RUN_ID,
          device: device.imei,
          protocol: device.protocol,
          seq,
          second,
          writtenAt: at.toISOString(),
          outcome: result.outcome,
          ms: result.ms,
          ackMs: result.ackMs ?? null,
          intervalS: device.interval,
          socketId: socketIdOf(socket),
        }) + '\n');
      }
      ledger.get(device.imei).push({
        second,
        writtenAt: at.toISOString(),
        outcome: result.outcome,
        ms: result.ms,
        ackMs: result.ackMs ?? null,
      });
    };
    const promise = run().finally(() => inflight.delete(promise));
    inflight.add(promise);
  };

  // The first frame goes out at the start of the round, then the interval carries it: a 60 s round at
  // 30 s must produce two frames per device (at 0 and at 30), and waiting a full interval for the
  // first frame produced one - a round that never exercised a kept-open connection.
  for (const device of devices) tick(device);
  const timers = devices.map((device) => setInterval(() => tick(device), device.interval * 1000));
  phases.sendStartedAt = new Date().toISOString();
  await new Promise((r) => setTimeout(r, DURATION_S * 1000));
  timers.forEach(clearInterval);
  // Sends still on the wire when the run ends are counted, not silently dropped: that is the one gap
  // a total cannot show.
  stats.pendingAtExit = inflight.size;
  await Promise.all([...inflight].slice(0, 5000));
  phases.sendEndedAt = new Date().toISOString();

  // 4. mass reconnect: every socket dropped, then every device back at once with one frame each. A
  // gateway that survives steady traffic and falls over when the fleet reconnects has not been tested.
  let reconnect = null;
  if (RECONNECT) {
    for (const socket of sockets.values()) socket.destroy();
    sockets.clear();
    const started = Date.now();
    const results = await Promise.all(
      devices.map(async (device) => {
        const opened = await connect('traccar', PROTOCOLS[device.protocol].port);
        if (!opened.socket) return { ok: false, code: opened.error, connectMs: opened.connectMs };
        const payload = frame(device.protocol, device.imei, new Date(), shape);
        const matcher = ACK[device.protocol];
        const delivered = await deliver(opened.socket, payload, { ack: matcher ? matcher(payload) : undefined });
        opened.socket.destroy();
        // A reconnect is a success when the connection opened and the frame was written; an ack is a
        // separate fact and is counted separately.
        return { ok: Boolean(delivered.writeCompleted), outcome: delivered.outcome, connectMs: opened.connectMs, ms: delivered.ms };
      }),
    );
    reconnect = {
      devices: results.length,
      connected: results.filter((r) => r.connectMs !== undefined && !r.code).length,
      written: results.filter((r) => r.ok).length,
      acked: results.filter((r) => r.outcome === 'ackReceived').length,
      failed: results.filter((r) => !r.ok).length,
      codes: results.reduce((acc, r) => (r.code ? { ...acc, [r.code]: (acc[r.code] ?? 0) + 1 } : acc), {}),
      connectMsP50: percentile(results.map((r) => r.connectMs), 50),
      connectMsP95: percentile(results.map((r) => r.connectMs), 95),
      wallMs: Date.now() - started,
    };
    phases.reconnectAt = new Date().toISOString();
  }

  const report = {
    phases,
    linkReadFailure,
    durationSeconds: DURATION_S,
    intervals: RATE,
    mode: MODE,
    devices: devices.length,
    linked: linkTimes.size,
    linkDeadlineSeconds: LINK_DEADLINE_S,
    stats: {
      ...stats,
      connectMs: undefined,
      ackMs: undefined,
      connectMsP50: percentile(stats.connectMs, 50),
      connectMsP95: percentile(stats.connectMs, 95),
      connectMsP99: percentile(stats.connectMs, 99),
      ackMsP50: percentile(stats.ackMs, 50),
      ackMsP95: percentile(stats.ackMs, 95),
      ackMsP99: percentile(stats.ackMs, 99),
      ackSamples: stats.ackMs.length,
    },
    reconnect,
    ledger: Object.fromEntries([...ledger.entries()]),
    perDevice: devices.map((device) => {
      const sends = ledger.get(device.imei);
      const seconds = new Set(sends.map((s) => s.second));
      return {
        imei: device.imei,
        protocol: device.protocol,
        interval: device.interval,
        linkedAfterMs: linkTimes.get(device.imei) ?? null,
        attempts: sends.length,
        ackReceived: sends.filter((s) => s.outcome === 'ackReceived').length,
        loginAck: sends.filter((s) => s.outcome === 'loginAck').length,
        unexpectedReply: sends.filter((s) => s.outcome === 'unexpectedReply' || s.outcome === 'bytesReceived').length,
        ackTimeout: sends.filter((s) => s.outcome === 'ackTimeout').length,
        socketClosed: sends.filter((s) => s.outcome === 'socketClosed').length,
        writeFailed: sends.filter((s) => s.outcome === 'writeFailed').length,
        distinctSeconds: seconds.size,
      };
    }),
  };
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, perDevice: `${devices.length} devices in ${REPORT}` }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

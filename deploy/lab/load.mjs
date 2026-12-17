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
import fs from 'node:fs';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

const API = arg('api', 'http://api:4000/api');
const DEVICES = Number(arg('devices', '200'));
const INTERVALS = arg('interval-set', '30,10,5').split(',').map(Number);
const DURATION_S = Number(arg('duration', '120'));
const LINK_DEADLINE_S = Number(arg('link-deadline', '300'));
// A second run of the same size needs its own identifiers, or every create answers 'already exists'.
const BASE = Number(arg('base', '0'));
const EMAIL = arg('email', 'lab-admin@awcit.test');
const PASSWORD = arg('password', 'lab-only-password');
const REPORT = arg('report', '/tmp/load-report.json');
const TRACCAR = arg('traccar', 'http://traccar:8082');
const TRACCAR_TOKEN = arg('traccar-token', process.env.TRACCAR_TOKEN ?? 'lab-service-token-not-used-anywhere-else');

/** The eight gateway protocols of this batch, each with its own identity shape and port. */
const PROTOCOLS = {
  gps103: { port: 5001, imei: (i) => `86900000${String(10000 + BASE + i)}` },
  tk103: { port: 5002, imei: (i) => `08707510${String(1000 + BASE + i)}` },
  gl100: { port: 5003, imei: (i) => `35946403${String(1000000 + BASE + i)}` },
  t55: { port: 5005, imei: (i) => `6Q51${String(100000000000 + BASE + i)}` },
  xexun: { port: 5006, imei: (i) => `35152502${String(1000000 + BASE + i)}` },
  totem: { port: 5007, imei: (i) => `86201003${String(1000000 + BASE + i)}` },
  enfora: { port: 5008, imei: (i) => `12345678${String(1000000 + BASE + i)}` },
  meiligao: { port: 5009, imei: (i) => `65789024${String(100000 + BASE + i)}` },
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

/** One send on a fresh connection, the way a device reconnects. Resolves with how it ended. */
const sendOnce = (port, buf) =>
  new Promise((resolve) => {
    const started = Date.now();
    const socket = net.connect({ host: 'traccar', port }, () => socket.write(buf));
    socket.setTimeout(3000, () => socket.destroy());
    socket.on('error', (err) => resolve({ outcome: 'error', code: err.code ?? err.message, ms: Date.now() - started }));
    socket.on('close', () => resolve({ outcome: 'sent', ms: Date.now() - started }));
    socket.resume();
  });

const shape = { lat: 31.2001, lon: 29.9187, speed: 44, heading: 132 };

async function main() {
  const login = await call('POST', '/auth/login', { email: EMAIL, password: PASSWORD });
  if (login.status >= 400) throw new Error(`login failed: ${login.status}`);

  // 1. register
  const perProtocol = Math.floor(DEVICES / Object.keys(PROTOCOLS).length);
  const devices = [];
  const registeredAt = Date.now();
  for (const [protocol, spec] of Object.entries(PROTOCOLS)) {
    for (let i = 0; i < perProtocol; i += 1) {
      const imei = spec.imei(i);
      const vehicle = await call('POST', '/vehicles', { name: `Load ${protocol} ${i}`, plate: `L${protocol.slice(0, 2).toUpperCase()}${pad(i, 3)}` });
      if (!vehicle.json?.id) throw new Error(`vehicle ${protocol} ${i}: ${vehicle.status}`);
      const device = await call('POST', '/devices', { imei, protocol, vehicleId: vehicle.json.id });
      if (!device.json?.id) throw new Error(`device ${imei}: ${device.status}`);
      devices.push({ protocol, imei, deviceId: device.json.id, interval: INTERVALS[i % INTERVALS.length] });
    }
  }
  const registeredMs = Date.now() - registeredAt;

  // 2. link: a device Traccar has not been told about cannot store anything, so the load waits for
  // every one of them to hold a Traccar id, and records when each one got it.
  const linkStarted = Date.now();
  const linkTimes = new Map();
  const known = async () => {
    const res = await fetch(`${TRACCAR}/api/devices`, { headers: { authorization: `Bearer ${TRACCAR_TOKEN}` } });
    if (!res.ok) return null;
    const list = (await res.json());
    return new Set(list.map((d) => String(d.uniqueId)));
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
  const linkMs = Date.now() - linkStarted;

  // 3. send, with a per-device, per-second ledger.
  const ledger = new Map(devices.map((d) => [d.imei, []]));
  const stats = { attempted: 0, sent: 0, error: 0, pendingAtExit: 0, byCode: {} };
  const inflight = new Set();
  const tick = async (device) => {
    const at = new Date();
    const buf = frame(device.protocol, device.imei, at, shape);
    const key = `${device.imei}@${at.toISOString().slice(0, 19)}`;
    stats.attempted += 1;
    const promise = sendOnce(PROTOCOLS[device.protocol].port, buf).then((result) => {
      ledger.get(device.imei).push({ second: at.toISOString().slice(0, 19), ...result, key });
      if (result.outcome === 'sent') stats.sent += 1;
      else {
        stats.error += 1;
        stats.byCode[result.code] = (stats.byCode[result.code] ?? 0) + 1;
      }
      inflight.delete(promise);
    });
    inflight.add(promise);
  };

  const timers = devices.map((device) => setInterval(() => void tick(device), device.interval * 1000));
  const startedAt = new Date().toISOString();
  await new Promise((r) => setTimeout(r, DURATION_S * 1000));
  timers.forEach(clearInterval);
  // Sends still on the wire when the run ends are counted, not silently dropped: that is the one gap
  // a total cannot show.
  stats.pendingAtExit = inflight.size;
  await Promise.all([...inflight].slice(0, 5000));

  const report = {
    startedAt,
    durationSeconds: DURATION_S,
    intervals: INTERVALS,
    devices: devices.length,
    registeredMs,
    linkMs,
    linked: linkTimes.size,
    linkDeadlineSeconds: LINK_DEADLINE_S,
    stats,
    perDevice: devices.map((device) => {
      const sends = ledger.get(device.imei);
      const seconds = new Set(sends.map((s) => s.second));
      return {
        imei: device.imei,
        protocol: device.protocol,
        interval: device.interval,
        linkedAfterMs: linkTimes.get(device.imei) ?? null,
        attempts: sends.length,
        sent: sends.filter((s) => s.outcome === 'sent').length,
        errors: sends.filter((s) => s.outcome !== 'sent').length,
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

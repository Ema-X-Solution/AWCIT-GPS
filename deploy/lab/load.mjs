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
import { connect, deliver, percentile } from './socket-probe.mjs';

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
  totem: (sent) => (reply) => {
    const text = reply.toString('latin1');
    if (text.startsWith('$$0014AA')) {
      const frame = sent.toString('latin1');
      const identifier = frame.slice(-6, -2);
      return text.includes(identifier) ? 'ack' : 'other';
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
  // it answers 400 (java.lang.ArithmeticException: integer overflow), so a failed read must be loud:
  // waiting out the deadline and reporting nothing is how a round looks like a pass.
  let linkReadFailure = null;
  const known = async () => {
    try {
      const res = await fetch(`${TRACCAR}/api/devices`, {
        headers: { authorization: `Bearer ${TRACCAR_TOKEN}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        linkReadFailure = `GET /api/devices -> HTTP ${res.status}: ${(await res.text()).slice(0, 120)}`;
        return null;
      }
      const list = await res.json();
      return new Set(list.map((d) => String(d.uniqueId)));
    } catch (err) {
      linkReadFailure = `GET /api/devices failed: ${err.name}: ${err.message}`;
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
  const stats = { attempted: 0, connectFailed: 0, writeCompleted: 0, ackReceived: 0, loginAck: 0, ackTimeout: 0, unexpectedReply: 0, socketClosed: 0, writeFailed: 0, reconnects: 0, pendingAtExit: 0, byCode: {}, connectMs: [], ackMs: [] };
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
      const result = await deliver(socket, buf, { ack: matcher ? matcher(buf) : undefined });
      if (!persistent) socket.destroy();
      if (result.ackMs !== undefined) stats.ackMs.push(result.ackMs);
      if (result.writeCompleted) stats.writeCompleted += 1;
      if (result.outcome === 'ackReceived') stats.ackReceived += 1;
      else if (result.outcome === 'loginAck') stats.loginAck += 1;
      else if (result.outcome === 'bytesReceived' || result.outcome === 'unexpectedReply') stats.unexpectedReply += 1;
      else if (result.outcome === 'ackTimeout') stats.ackTimeout += 1;
      else if (result.outcome === 'socketClosed') stats.socketClosed += 1;
      else {
        stats.writeFailed += 1;
        stats.byCode[result.code] = (stats.byCode[result.code] ?? 0) + 1;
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

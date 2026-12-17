#!/usr/bin/env node
/**
 * Joins the per-frame ledger to the two databases, so every frame has one final outcome.
 *
 *   node deploy/lab/ledger-enrich.mjs --ledger /tmp/ledger.ndjson --rows /tmp/rows.txt \
 *        --receipts /tmp/receipts.txt --from 2026-12-17T08:40:00Z --to 2026-12-17T08:50:00Z \
 *        --out /tmp/ledger-enriched.ndjson
 *
 * The load tool writes what it did (device, protocol, sequence, socket, frame second, write and ack
 * outcome). It cannot know what the servers made of it. `rows.txt` is the product's answer - one line
 * per stored position: imei|second|fingerprint|traccar_position_id|record_source - and `receipts.txt`
 * is Traccar's own record that it read the position: imei|traccar_position_id|received_at. The join
 * key is (device, frame second) for the product and (device, Traccar position id) for the receipt, so
 * a frame is never matched to a position by counting.
 *
 * The product has no surrogate row id: a row is identified by (device_id, ts, fingerprint), so the
 * fingerprint is the position id this file reports.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

const LEDGER = arg('ledger');
const ROWS = arg('rows');
const RECEIPTS = arg('receipts');
const FROM = arg('from');
const TO = arg('to');
const OUT = arg('out', '/tmp/ledger-enriched.ndjson');
const TRACCAR = arg('traccar', 'http://traccar:8082');
const TOKEN = arg('token', process.env.TRACCAR_TOKEN ?? 'lab-service-token-not-used-anywhere-else');

const pairs = (path) => readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map((l) => l.split('|'));
const lines = readFileSync(LEDGER, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));

const rows = new Map();
for (const [imei, second, fingerprint, , recordSource] of pairs(ROWS)) {
  rows.set(`${imei}@${second}`, { fingerprint, recordSource });
}
const receipts = new Map();
for (const [imei, positionId, receivedAt] of pairs(RECEIPTS)) {
  receipts.set(`${imei}@${positionId}`, receivedAt);
}

const devices = await (await fetch(`${TRACCAR}/api/devices?all=true`, {
  headers: { authorization: `Bearer ${TOKEN}` },
})).json();
const traccarId = new Map(devices.map((d) => [String(d.uniqueId), d.id]));

// One read per device, not one per frame: a round of 200 devices is 200 reads whatever its rate.
const positionBySecond = new Map();
for (const imei of new Set(lines.map((l) => l.device))) {
  const id = traccarId.get(imei);
  const map = new Map();
  if (id) {
    const positions = await (await fetch(`${TRACCAR}/api/positions?deviceId=${id}&from=${FROM}&to=${TO}`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    })).json();
    if (Array.isArray(positions)) for (const p of positions) map.set(String(p.fixTime).slice(0, 19), p.id);
  }
  positionBySecond.set(imei, map);
}

let withRow = 0, withPosition = 0, withReceipt = 0;
const enriched = lines.map((line) => {
  const row = rows.get(`${line.device}@${line.second}`);
  const positionId = positionBySecond.get(line.device)?.get(line.second) ?? null;
  const receiptAt = positionId ? receipts.get(`${line.device}@${positionId}`) ?? null : null;
  if (row) withRow += 1;
  if (positionId) withPosition += 1;
  if (receiptAt) withReceipt += 1;
  return {
    ...line,
    traccarPositionId: positionId,
    awcitFingerprint: row?.fingerprint ?? null,
    recordSource: row?.recordSource ?? null,
    receiptAt,
    finalOutcome: !row ? 'missing' : receiptAt ? 'stored+receipt' : 'stored',
  };
});

writeFileSync(OUT, enriched.map((l) => JSON.stringify(l)).join('\n') + '\n');
console.log(JSON.stringify({
  frames: lines.length,
  withProductRow: withRow,
  withTraccarPosition: withPosition,
  withReceipt,
  missing: lines.length - withRow,
}));

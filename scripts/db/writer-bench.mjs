// Live PositionWriter latency: one record per call, the way the forward endpoint calls it, and in
// batches, the way a replay does. Reports throughput and p50/p95/p99 from the calls themselves.
//
//   node scripts/db/writer-bench.mjs --db postgresql://.../awcit [--calls 2000] [--batch 1]
import { createRequire } from 'node:module';
import { assertTestDatabaseUrl } from '../lib/test-db-guard.mjs';

const require = createRequire(import.meta.url);
const { positionFingerprint } = require('@awcit/core');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};
const databaseUrl = arg('db');
if (!databaseUrl) throw new Error('--db is required');
// It deletes the bench device's positions: only a disposable local _test database may be named.
assertTestDatabaseUrl(databaseUrl, '--db');
const calls = Number(arg('calls', 2000));
const batch = Number(arg('batch', 1));
const imei = arg('imei', '869000000000999');

process.env.DATABASE_URL = databaseUrl;
const { createPrisma } = require('@awcit/db');
const { PositionWriter } = require('../../apps/ingest/dist/persistence/position-writer.service.js');
const { PrismaService } = require('../../apps/ingest/dist/persistence/prisma.service.js');

const prisma = createPrisma();
const service = new PrismaService();
await service.$connect();
const writer = new PositionWriter(service);

const existing = await prisma.device.findUnique({ where: { imei } });
if (existing) await prisma.position.deleteMany({ where: { deviceId: existing.id } });
await prisma.device.deleteMany({ where: { imei } });
const vehicle = await prisma.vehicle.create({ data: { name: `Bench ${imei}`, plate: `BN ${Date.now() % 100000}` } });
const device = await prisma.device.create({ data: { imei, vehicleId: vehicle.id } });
const known = { id: device.id, imei, vehicleId: vehicle.id, enabled: true };

const record = (i) => {
  const ts = new Date(Date.UTC(2027, 0, 1) + i * 10_000);
  return {
    timestamp: ts,
    deviceTime: ts,
    latitude: 24.7 + (i % 1000) / 100000,
    longitude: 46.6 + (i % 1000) / 100000,
    speedKmh: 60,
    heading: 48,
    altitude: 10,
    satellites: 9,
    gpsValid: true,
    attributes: { ignition: true, externalVoltageMv: 12400, batteryLevelPct: 85 },
  };
};

const latencies = [];
let inserted = 0;
const started = process.hrtime.bigint();
for (let c = 0; c < calls; c++) {
  const records = Array.from({ length: batch }, (_, k) => record(c * batch + k));
  const t0 = process.hrtime.bigint();
  inserted += await writer.save(known, records);
  latencies.push(Number(process.hrtime.bigint() - t0) / 1e6);
}
const totalMs = Number(process.hrtime.bigint() - started) / 1e6;
latencies.sort((a, b) => a - b);
const at = (p) => latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))];

const rows = await prisma.position.count({ where: { deviceId: device.id } });
await prisma.position.deleteMany({ where: { deviceId: device.id } });
await prisma.device.deleteMany({ where: { id: device.id } });
await prisma.vehicle.deleteMany({ where: { id: vehicle.id } });
await service.$disconnect();
await prisma.$disconnect();

process.stdout.write(`${JSON.stringify({
  database: databaseUrl.replace(/^.*@/, ''),
  recordsPerCall: batch,
  calls,
  rowsInserted: inserted,
  rowsInTable: rows,
  totalMs: Number(totalMs.toFixed(1)),
  rowsPerSecond: Number(((inserted / totalMs) * 1000).toFixed(0)),
  callsPerSecond: Number(((calls / totalMs) * 1000).toFixed(0)),
  p50Ms: Number(at(50).toFixed(2)),
  p95Ms: Number(at(95).toFixed(2)),
  p99Ms: Number(at(99).toFixed(2)),
  maxMs: Number(latencies[latencies.length - 1].toFixed(2)),
}, null, 2)}\n`);

// Turns the per-scenario JSON files into one markdown table.
//
// Usage: node scripts/loadtest/report.mjs [outDir] [--machine "1 vCPU, 2 GB RAM, no swap"]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const dir = process.argv[2] ?? process.env.LOADTEST_OUT ?? '/tmp/loadtest';
const machineArg = process.argv.indexOf('--machine');
const machine = machineArg > -1 ? process.argv[machineArg + 1] : 'unrecorded';

const files = readdirSync(dir).filter((f) => f.endsWith('.json') && !f.endsWith('-sim.json'));
const results = files.map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')));
results.sort((a, b) => a.devices - b.devices || a.intervalSeconds - b.intervalSeconds);

const cell = (v) => (v === null || v === undefined ? '—' : String(v));

const header =
  '| Scenario | Devices | Interval | Positions/s | Sent | Reached API | Stored | Duplicates | Lost before API | Lost after API | p50 ms | p95 ms | p99 ms | CPU % (3 procs) | Peak RAM MB (T/I/P) | DB growth MB | Settled ms |';
const rule =
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';

const lines = results.map((r) =>
  [
    `| ${r.scenario}${r.notes ? '' : ''} `,
    cell(r.devices),
    `${cell(r.intervalSeconds)} s`,
    cell(r.messagesPerSecond),
    cell(r.sent),
    cell(r.receivedByApi),
    cell(r.storedByApi),
    cell(r.duplicates),
    cell(r.lostBeforeApi),
    cell(r.lostAfterApi),
    cell(r.latencyMs.p50),
    cell(r.latencyMs.p95),
    cell(r.latencyMs.p99),
    cell(r.cpuPercentTotal),
    `${r.peakRssMb.traccar} / ${r.peakRssMb.ingest} / ${r.peakRssMb.postgres}`,
    cell(r.databaseSizeMb.growth),
    cell(r.settleAfterLastSendMs),
  ].join(' | ') + ' |',
);

const out = [
  '# Device layer: load test results',
  '',
  `Machine: ${machine}`,
  '',
  'Traccar 6.18.1 (JRE 21, -Xmx512m), PostgreSQL 19 (embedded), apps/ingest (Node 24), simulator and database on the same box.',
  'CPU is the sum of the three processes over the run, as a percentage of one core. "Lost before API" is what',
  'Traccar accepted and never forwarded; "Lost after API" is what the endpoint received and did not store,',
  'duplicated or rejected. Both should be 0.',
  '',
  header,
  rule,
  ...lines,
  '',
  '## Notes per scenario',
  '',
  ...results.map((r) => `- **${r.scenario}**: ${r.notes || '—'}`),
  '',
].join('\n');

writeFileSync(`${dir}/report.md`, out);
process.stdout.write(out);

// The comparison tool itself, executed as a process.
//
// identity-key.mjs is a module the comparison uses; testing it proves the key, not the counts the tool
// prints. These tests run compare.mjs the way an operator runs it - a samples file, a database, a
// Traccar that answers - and assert the numbers it prints, so an accounting defect cannot hide behind
// a green module test.
//
// Needs a migrated database and psql. Skipped without DATABASE_URL.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertTestDatabaseUrl } from '../../lib/test-db-guard.mjs';

const db = process.env.AWCIT_TEST_DATABASE_URL ?? process.env.DATABASE_URL;
// Cleanup deletes positions/devices: a set-but-production URL is refused, not skipped.
if (db) assertTestDatabaseUrl(db, 'AWCIT_TEST_DATABASE_URL/DATABASE_URL');
const skip = db ? false : 'needs DATABASE_URL pointing at a migrated _test database';
const script = new URL('../compare.mjs', import.meta.url).pathname;

const IMEI = '860000000000901';
const TS = Date.UTC(2026, 11, 15, 9, 0, 0, 250);
const LAT = 24.7136;
const LON = 46.6753;
const KMH = 60;
// Traccar reports speed in knots; the comparison multiplies by 1.852, so this is the value that comes
// back as exactly 60 km/h and matches the device leg.
const KNOTS = KMH / 1.852;

const psql = (sql) => {
  const r = spawnSync('psql', [db, '-v', 'ON_ERROR_STOP=1', '-tAc', sql], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`psql failed: ${r.stderr}`);
  return r.stdout.trim();
};

const available = (() => {
  if (skip) return false;
  const r = spawnSync('psql', ['--version'], { encoding: 'utf8' });
  return r.status === 0;
})();

const cleanup = () => {
  psql(`DELETE FROM positions WHERE device_id IN (SELECT id FROM devices WHERE imei = '${IMEI}')`);
  psql(`DELETE FROM devices WHERE imei = '${IMEI}'`);
  psql(`DELETE FROM vehicles WHERE name = 'compare test truck'`);
};

const setup = () => {
  cleanup();
  psql(`INSERT INTO vehicles (id, name, plate) VALUES (gen_random_uuid(), 'compare test truck', 'CT 001')`);
  psql(
    `INSERT INTO devices (id, imei, vehicle_id, traccar_device_id) ` +
      `SELECT gen_random_uuid(), '${IMEI}', id, 77 FROM vehicles WHERE name = 'compare test truck'`,
  );
  psql(
    `INSERT INTO positions (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites,
                            gps_valid, attributes, fingerprint, device_time)
     SELECT d.id, d.vehicle_id, to_timestamp(${TS} / 1000.0), ${LAT}, ${LON}, ${KMH}, 45, 10, 9, true,
            '{"ignition": true}'::jsonb, 'v2:${'a'.repeat(64)}', to_timestamp(${TS} / 1000.0)
       FROM devices d WHERE d.imei = '${IMEI}'`,
  );
};

/** A Traccar that holds the same record, and nothing else. */
const stub = async () =>
  new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const body = JSON.stringify([
        {
          deviceTime: new Date(TS).toISOString(),
          fixTime: new Date(TS).toISOString(),
          latitude: LAT,
          longitude: LON,
          speed: KNOTS,
          attributes: { ignition: true, sat: 9 },
        },
      ]);
      res.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
      res.end(body);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });

/**
 * Run the comparison as an operator does, and read what it printed.
 *
 * The Traccar stub lives in this process, so the child has to run asynchronously: spawnSync would
 * block the event loop that answers the stub's own requests, and the comparison would wait for a
 * Traccar that cannot reply.
 */
const run = (samplesPath, traccarUrl, extra = []) =>
  new Promise((resolve) => {
    const out = join(mkdtempSync(join(tmpdir(), 'compare-')), 'report.md');
    const child = spawn(
      process.execPath,
      [script, '--samples', samplesPath, '--from', '2026-12-15T00:00:00Z', '--to', '2026-12-16T00:00:00Z',
        '--db', db, '--traccar', traccarUrl, '--out', out, ...extra],
      { env: { ...process.env } },
    );
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 20000);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (status) => {
      clearTimeout(timer);
      const start = stdout.lastIndexOf('\n{');
      const totals = start === -1 ? null : JSON.parse(stdout.slice(start));
      resolve({ status, totals, stderr, stdout });
    });
  });

test('one record without a fix is one record on every leg', { skip }, async () => {
  setup();
  const server = await stub();
  try {
    const dir = mkdtempSync(join(tmpdir(), 'compare-samples-'));
    const samples = join(dir, 'samples.jsonl');
    writeFileSync(
      samples,
      `${JSON.stringify({ imei: IMEI, ts: new Date(TS).toISOString(), lat: LAT, lon: LON, kmh: KMH, attrs: { ignition: true } })}\n`,
    );
    const { status, totals, stderr } = await run(samples, `http://127.0.0.1:${server.address().port}`, ['--strict']);
    // The record is sent once, held by Traccar once and stored once: nothing is missing anywhere.
    assert.equal(totals.sent, 1);
    assert.equal(totals.matchedAllThree, 1);
    assert.equal(totals.missingInTraccar, 0);
    assert.equal(totals.missingInUs, 0);
    assert.equal(totals.extraInUs, 0);
    assert.equal(totals.duplicatedInSent, 0);
    // Its fix is unknown, so the run is incomplete and says so, and a strict run does not pass.
    assert.equal(totals.samplesWithoutFix, 1);
    assert.equal(totals.verificationIncomplete, true);
    assert.equal(totals.fixCompared, false);
    assert.match(stderr, /carry no fix information/);
    assert.equal(status, 5);
  } finally {
    server.closeAllConnections?.();
    server.close();
    cleanup();
  }
});

test('a timestamp-only sample is counted as sent', { skip }, async () => {
  setup();
  const server = await stub();
  try {
    const dir = mkdtempSync(join(tmpdir(), 'compare-samples-'));
    const samples = join(dir, 'samples.csv');
    writeFileSync(samples, `${IMEI},${TS}\n`);
    const { status, totals, stderr } = await run(samples, `http://127.0.0.1:${server.address().port}`, ['--strict']);
    // One line in the log is one record sent: it used to report sent=0 while matching the record.
    assert.equal(totals.sent, 1);
    assert.equal(totals.matchedAllThree, 1);
    assert.equal(totals.missingInTraccar, 0);
    assert.equal(totals.missingInUs, 0);
    assert.equal(totals.extraInUs, 0);
    assert.equal(totals.reconciliationMode, 'TIMESTAMP_FALLBACK');
    // Without content there is nothing to certify, and a strict run says so with its exit code.
    assert.match(stderr, /carries no content/);
    assert.equal(status, 5);
  } finally {
    server.closeAllConnections?.();
    server.close();
    cleanup();
  }
});

test('a record stored twice is reported as a duplicate, not as a match', { skip }, async () => {
  setup();
  const server = await stub();
  try {
    psql(
      `INSERT INTO positions (device_id, vehicle_id, ts, lat, lon, speed_kmh, heading, altitude, satellites,
                              gps_valid, attributes, fingerprint, device_time)
       SELECT d.id, d.vehicle_id, to_timestamp(${TS} / 1000.0 + 0.001), ${LAT}, ${LON}, ${KMH}, 45, 10, 9,
              true, '{"ignition": true}'::jsonb, 'v2:${'b'.repeat(64)}', to_timestamp(${TS} / 1000.0 + 0.001)
         FROM devices d WHERE d.imei = '${IMEI}'`,
    );
    const dir = mkdtempSync(join(tmpdir(), 'compare-samples-'));
    const samples = join(dir, 'samples.jsonl');
    writeFileSync(
      samples,
      `${JSON.stringify({ imei: IMEI, ts: new Date(TS).toISOString(), lat: LAT, lon: LON, kmh: KMH, sats: 9, attrs: { ignition: true } })}\n`,
    );
    const { totals } = await run(samples, `http://127.0.0.1:${server.address().port}`);
    assert.equal(totals.sent, 1);
    assert.equal(totals.matchedAllThree, 1);
    // The second row is ours alone: extra, not a second match and not a duplicate of the sent record.
    assert.equal(totals.extraInUs, 1);
  } finally {
    server.closeAllConnections?.();
    server.close();
    cleanup();
  }
});

test('a known-fix and an unknown-fix line for one record do not match twice', { skip }, async () => {
  setup();
  const server = await stub();
  try {
    const dir = mkdtempSync(join(tmpdir(), 'compare-samples-'));
    const samples = join(dir, 'samples.jsonl');
    writeFileSync(
      samples,
      `${JSON.stringify({ imei: IMEI, ts: new Date(TS).toISOString(), lat: LAT, lon: LON, kmh: KMH, sats: 9, attrs: { ignition: true } })}\n` +
        `${JSON.stringify({ imei: IMEI, ts: new Date(TS).toISOString(), lat: LAT, lon: LON, kmh: KMH, attrs: { ignition: true } })}\n`,
    );
    const { totals } = await run(samples, `http://127.0.0.1:${server.address().port}`);
    // One received record, described by two lines: matched once, and the second line is a sample
    // defect, not a record missing in Traccar or missing in us.
    assert.equal(totals.sent, 2);
    assert.equal(totals.matchedAllThree, 1);
    assert.equal(totals.missingInTraccar, 0);
    assert.equal(totals.missingInUs, 0);
    assert.equal(totals.extraInUs, 0);
    assert.equal(totals.duplicatedInSent, 1);
  } finally {
    server.closeAllConnections?.();
    server.close();
    cleanup();
  }
});

// The catalog sync runs in the middle of a release, on a server, after the migrations. Its failure
// path is the one that matters: a release that cannot sync has to put back what it stopped, and it
// has to do that even when the command it just ran wrote no log at all.
//
// These tests run the real functions from deploy/lib/catalog-sync.sh against a fake `docker`, so the
// order of the calls is the thing under test: project, verify, and on failure start ingest and the
// previous slot again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, chmodSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const lib = path.resolve(here, '../lib/catalog-sync.sh');

/**
 * A fake docker that records every call and answers per mode:
 *   apply-fails   the first `run` exits 1 and writes nothing
 *   drift-left    both runs succeed, the report still shows drift
 *   clean         both runs succeed, the report is clean
 * `ps -q <service>` answers with an id, so a service counts as running.
 */
function fakeDocker(dir, mode) {
  const calls = path.join(dir, 'calls.log');
  const bin = path.join(dir, 'docker');
  const body = [
    '#!/usr/bin/env bash',
    'printf \'%s\\n\' "$*" >> ' + JSON.stringify(calls),
    'if [ "$1" = "compose" ]; then shift 3; fi   # compose -f <file> <verb> ...',
    'case "$1" in',
    '  run)',
    '    if [ "' + mode + '" = "apply-fails" ]; then exit 1; fi',
    // The device catalog import is judged by its exit code, not by a report a person has to read.
    '    case "$*" in',
    '      *import-device-catalog*)',
    '        case "$*" in *--check*)',
    '          if [ "' + mode + '" = "models-drift" ]; then printf \'{"toInsert": 5}\'; exit 1; fi ;;',
    '        esac',
    '        printf \'{"publishedRows": 2192, "toInsert": 0, "unchanged": 2192}\'; exit 0 ;;',
    '    esac',
    '    if [ "' + mode + '" = "drift-left" ]; then printf \'{"drift": 3, "written": 0}\'; exit 0; fi',
    '    printf \'{"protocols": 269, "models": 6, "drift": 0, "written": 0}\'',
    '    ;;',
    '  ps) printf \'container-id\\n\' ;;',
    '  *) ;;',
    'esac',
    'exit 0',
    '',
  ].join('\n');
  writeFileSync(bin, body);
  chmodSync(bin, 0o755);
  return { calls, bin };
}

function runLib(dir, mode, { windowOpened = '1', active = 'green' } = {}) {
  const { calls, bin } = fakeDocker(dir, mode);
  const script = `
set -euo pipefail
log() { printf '%s\\n' "$*"; }
wait_healthy() { printf 'wait_healthy %s\\n' "$1"; return 0; }
NEW=ghcr.io/x/awcit-gps:test
COMPOSE=(docker compose -f docker-compose.yml)
ACTIVE=${active}
WINDOW_OPENED=${windowOpened}
CATALOG_SYNC_OUT=${path.join(dir, 'sync.out')}
CATALOG_VERIFY_OUT=${path.join(dir, 'verify.out')}
. ${lib}
run_catalog_sync_or_fail
`;
  let status = 0;
  let out = '';
  try {
    out = execFileSync('bash', ['-c', script], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
      stdio: 'pipe',
    });
  } catch (e) {
    status = e.status ?? 1;
    out = `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
  return { status, out, calls: existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [] };
}

test('a clean sync lets the release continue and touches no service', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'catsync-'));
  try {
    const r = runLib(dir, 'clean');
    assert.equal(r.status, 0, r.out);
    assert.equal(r.calls.filter((c) => c.includes(' start ')).length, 0);
    // Two runs: project, then report. The second one is what proves the first finished the job.
    assert.equal(r.calls.filter((c) => c.includes('sync-protocols.mjs')).length, 2);
    // The published device catalog is imported after the protocol projection and checked afterwards.
    assert.equal(r.calls.filter((c) => c.includes('import-device-catalog.mjs')).length, 2);
    assert.ok(
      r.calls.findIndex((c) => c.includes('sync-protocols.mjs')) < r.calls.findIndex((c) => c.includes('import-device-catalog.mjs')),
      'the catalog is imported after the protocols exist',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failed first run with no log written still restores ingest and the previous slot', () => {
  // The regression: reading the missing log file took the restore path down with it under pipefail.
  const dir = mkdtempSync(path.join(tmpdir(), 'catsync-'));
  try {
    const r = runLib(dir, 'apply-fails');
    assert.equal(r.status, 1);
    assert.match(r.out, /no log:/);
    const started = r.calls.filter((c) => c.includes(' start '));
    assert.deepEqual(started.map((c) => c.trim().split(' ').pop()), ['api-green', 'ingest']);
    assert.match(r.out, /api-green answers after the failed release/);
    assert.match(r.out, /ingest is running again/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a report that still shows drift fails the release even though both runs exited 0', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'catsync-'));
  try {
    const r = runLib(dir, 'drift-left');
    assert.equal(r.status, 1);
    assert.match(r.out, /code 3/);
    assert.equal(r.calls.filter((c) => c.includes(' start ')).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('without a write window nothing is started, because nothing was stopped', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'catsync-'));
  try {
    const r = runLib(dir, 'apply-fails', { windowOpened: '0' });
    assert.equal(r.status, 1);
    assert.match(r.out, /no service was stopped for this release/);
    assert.equal(r.calls.filter((c) => c.includes(' start ')).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a device catalog that still disagrees with the published list fails the release', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'catalog-sync-'));
  try {
    const r = runLib(dir, 'models-drift');
    // Exit code 6: the import's --check found rows still to write, so the release stops before the
    // slot switch instead of serving a catalog that is missing them.
    assert.equal(r.status, 1);
    assert.match(r.out, /code 6/);
    assert.equal(r.calls.filter((c) => c.includes(' start ')).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

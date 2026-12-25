// The pre-migrate backup's failure path, against a fake docker: a failed dump or a failed offsite
// hook must return non-zero (deploy.sh then stops before migrating), and the hook must receive the
// archive's host path.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const lib = fileURLToPath(new URL('../lib/pre-migrate-backup.sh', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'awcit-backup-'));
// Fake `docker`: records its arguments, prints the promoted archive path like the real container
// script, and fails when FAKE_DOCKER_FAIL=1.
writeFileSync(join(dir, 'docker'), `#!/bin/sh
printf '%s\\n' "$@" >> "${dir}/docker-args"
if [ "\${FAKE_DOCKER_FAIL:-}" = "1" ]; then echo "pg_dump: connection refused" >&2; exit 1; fi
echo "/backups/awcit-pre-migrate-20261225T000000Z.sql.gz"
`);
chmodSync(join(dir, 'docker'), 0o755);

const run = (env) => spawnSync('bash', ['-c', `
  set -u
  log() { printf '%s\\n' "$*"; }
  NEW=ghcr.io/example/awcit-gps:abc
  COMPOSE=(docker compose -f docker-compose.yml)
  . "${lib}"
  pre_migrate_backup
`], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ...env } });

test('a successful dump with no offsite hook proceeds', () => {
  const r = run({ BACKUP_OFFSITE_CMD: '' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /awcit-pre-migrate-20261225T000000Z\.sql\.gz/);
  const args = readFileSync(join(dir, 'docker-args'), 'utf8');
  assert.match(args, /pg_dump -h db -U awcit awcit/);
  assert.doesNotMatch(args, /prune/);
});

test('a failed dump returns non-zero so the deploy stops before migrating', () => {
  const r = run({ FAKE_DOCKER_FAIL: '1', BACKUP_OFFSITE_CMD: 'true' });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /nothing was migrated/);
});

test('the offsite hook receives BACKUP_FILE and its failure stops the deploy', () => {
  const marker = join(dir, 'offsite-ran');
  const ok = run({ BACKUP_OFFSITE_CMD: `printf '%s' "$BACKUP_FILE" > ${marker}` });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.equal(readFileSync(marker, 'utf8'), './backups/awcit-pre-migrate-20261225T000000Z.sql.gz');
  const bad = run({ BACKUP_OFFSITE_CMD: 'exit 3' });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stdout, /offsite hook.*failed; nothing was migrated/);
});

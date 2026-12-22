// The Traccar directory on the server runs the repository's files, or the deploy says so.
//
// The deploy resets /opt/awcit-gps only, so the Traccar stack's own copy drifted: on 2026-12-22 it ran
// an init-protocols.mjs from 2026-12-15 that ignored the new protocol list. install.sh copies what the
// repository owns and --check reports drift without writing. traccar.xml is never copied: it holds the
// database password, the admin password and the forward secret, and lives only on the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const script = path.join(repoRoot, 'deploy/traccar/install.sh');
const repoDir = path.join(repoRoot, 'deploy/traccar');

const run = (target, args = []) => {
  try {
    const stdout = execFileSync('bash', [script, ...args], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: { ...process.env, TRACCAR_DIR: target },
    });
    return { code: 0, stdout, stderr: '' };
  } catch (err) {
    return { code: err.status ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
};

/** A server directory as it looked on 2026-12-22: an older script, its own traccar.xml, no example. */
const serverDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'traccar-dir-'));
  copyFileSync(path.join(repoDir, 'docker-compose.traccar.yml'), path.join(dir, 'docker-compose.traccar.yml'));
  writeFileSync(path.join(dir, 'init-protocols.mjs'), '// the 2026-12-15 copy\n');
  writeFileSync(path.join(dir, 'traccar.xml'), 'database.password=secret\n');
  return dir;
};

test('--check reports drift and writes nothing', () => {
  const dir = serverDir();
  const before = readFileSync(path.join(dir, 'init-protocols.mjs'), 'utf8');
  const result = run(dir, ['--check']);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /drift: .*init-protocols\.mjs differs/);
  assert.match(result.stderr, /traccar\.xml\.example does not exist/);
  assert.equal(readFileSync(path.join(dir, 'init-protocols.mjs'), 'utf8'), before, 'nothing was written');
});

test('installing copies the repository file and keeps the one it replaced', () => {
  const dir = serverDir();
  const result = run(dir);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(
    readFileSync(path.join(dir, 'init-protocols.mjs'), 'utf8'),
    readFileSync(path.join(repoDir, 'init-protocols.mjs'), 'utf8'),
  );
  const backups = readdirSync(dir).filter((f) => f.startsWith('init-protocols.mjs.bak-'));
  assert.equal(backups.length, 1, 'the replaced copy is kept, so a hand edit can be recovered');
});

test('traccar.xml is never copied or rewritten', () => {
  const dir = serverDir();
  assert.equal(run(dir).code, 0);
  assert.equal(readFileSync(path.join(dir, 'traccar.xml'), 'utf8'), 'database.password=secret\n');
});

test('a second run changes nothing, and --check then passes', () => {
  const dir = serverDir();
  assert.equal(run(dir).code, 0);
  const again = run(dir);
  assert.equal(again.code, 0);
  assert.match(again.stdout, /are the repository's/);
  assert.doesNotMatch(again.stdout, /updated|installed/, 'nothing differed, so nothing was written');
  const check = run(dir, ['--check']);
  assert.equal(check.code, 0);
  assert.match(check.stdout, /match deploy\/traccar/);
});

test('a directory that does not exist is refused instead of created', () => {
  const missing = path.join(mkdtempSync(path.join(tmpdir(), 'traccar-missing-')), 'nope');
  const result = run(missing);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /no Traccar directory/);
  assert.equal(existsSync(missing), false);
});

test('an unknown argument is refused', () => {
  const dir = serverDir();
  const result = run(dir, ['--force']);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /usage: .*--check/);
});

test('the files the script owns are the ones the deploy needs, and traccar.xml is not one', () => {
  const source = readFileSync(script, 'utf8');
  assert.match(source, /OWNED=\(docker-compose\.traccar\.yml init-protocols\.mjs traccar\.xml\.example\)/);
  assert.doesNotMatch(source, /OWNED=\([^)]*\btraccar\.xml\b[^.]/);
  mkdirSync(path.join(tmpdir(), 'noop'), { recursive: true });
});

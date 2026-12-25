// The stale-deploy guard, against a real git history: an older commit must never replace a newer
// live one, a newer or identical one may, and diverged histories fall back to committer date.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const guard = fileURLToPath(new URL('../lib/deploy-guard.sh', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'awcit-guard-'));
const git = (args, env = {}) =>
  execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }).trim();
git(['init', '-q', '-b', 'main']);
git(['config', 'user.email', 'test@example.invalid']);
git(['config', 'user.name', 'Guard Test']);

const commit = (name, date) => {
  writeFileSync(join(dir, name), name);
  git(['add', name]);
  const env = { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  git(['commit', '-q', '-m', name], env);
  return git(['rev-parse', 'HEAD']);
};
const a = commit('a.txt', '2026-12-25T01:00:00Z');
const b = commit('b.txt', '2026-12-25T02:00:00Z');
const c = commit('c.txt', '2026-12-25T03:00:00Z');
// A diverged commit committed before b: ancestry cannot order it against b, the date must.
git(['checkout', '-q', '-b', 'side', a]);
const oldSide = commit('side.txt', '2026-12-25T01:30:00Z');
git(['checkout', '-q', 'main']);

const run = (candidate, liveSha) => {
  const imageFile = join(dir, '.current-image');
  writeFileSync(imageFile, liveSha ? `ghcr.io/example/awcit-gps:${liveSha}\n` : 'awcit-gps:local\n');
  return spawnSync('bash', [guard, candidate, imageFile], { cwd: dir, encoding: 'utf8' }).status;
};

test('an ancestor of the live commit is stale (exit 10)', () => {
  assert.equal(run(a, b), 10);
  assert.equal(run(b, c), 10);
});
test('a descendant of the live commit proceeds', () => {
  assert.equal(run(c, b), 0);
});
test('redeploying the live commit itself proceeds', () => {
  assert.equal(run(b, b), 0);
});
test('a diverged candidate older than live is stale', () => {
  assert.equal(run(oldSide, b), 10);
});
test('no live SHA tag yet proceeds (first deploy)', () => {
  assert.equal(run(a, null), 0);
});
test('an unknown candidate is refused, not deployed', () => {
  assert.notEqual(run('0'.repeat(40), b), 0);
});

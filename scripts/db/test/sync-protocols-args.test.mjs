// The projection script writes the `protocols` table, so a mistyped --db must stop it before it
// connects anywhere. Both cases below run with DATABASE_URL pointing at a database that does not
// exist: if the guard ever stopped working, the script would fail on the connection instead of on
// the argument, and these assertions would catch the difference.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sync-protocols.mjs');
const unreachable = 'postgresql://nobody@127.0.0.1:1/nothing';

function run(args) {
  try {
    execFileSync(process.execPath, [script, ...args], {
      encoding: 'utf8',
      stdio: 'pipe',
      env: { ...process.env, DATABASE_URL: unreachable },
    });
    return { status: 0, stderr: '' };
  } catch (e) {
    return { status: e.status, stderr: String(e.stderr ?? '') };
  }
}

test('refuses --apply --db with no value instead of writing to DATABASE_URL', () => {
  // The regression: `--apply` used to be read as the value of a missing --db.
  const r = run(['--apply', '--db']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /--db needs a postgres URL/);
  assert.doesNotMatch(r.stderr, /connect|ECONNREFUSED/i);
});

test('refuses a --db value that is not a postgres URL', () => {
  const r = run(['--db', 'mysql://root@localhost/awcit']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /--db needs a postgres URL/);
  assert.doesNotMatch(r.stderr, /connect|ECONNREFUSED/i);
});

test('refuses --db followed by another flag', () => {
  const r = run(['--db', '--apply']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /--db needs a postgres URL/);
  assert.doesNotMatch(r.stderr, /connect|ECONNREFUSED/i);
});

// Checks the database before `prisma migrate deploy` runs, so a deploy never walks into a migration it
// cannot undo with the slots still serving writes.
//
// Exit codes, which is all deploy.sh branches on:
//
//   0   safe to migrate with the live slots serving.
//   10  the pending set contains a contract migration and the database holds data: migrate with writes
//       stopped (the caller opens the window, then calls this again with --window).
//   20  refuse. Migrating would lose or misrepresent data; a person has to look first.
//   1   the check itself could not run (no psql, no DATABASE_URL, database unreachable). The caller
//       must not migrate on a check that did not answer.
//
// A database with no migrations applied yet is a fresh one: there is nothing to lose, so the first
// deploy of an empty database needs no window and no manual step.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = resolve(here, '../../packages/db/prisma/migrations');
const window = process.argv.includes('--window');

const url = process.env.DATABASE_URL;
if (!url) fail(1, 'DATABASE_URL is not set');

// Prisma's own URL carries query parameters libpq has never heard of (`?schema=public`, pool sizes), and
// psql rejects the whole URL over one of them: "invalid URI query parameter: schema". The parameters mean
// nothing to psql and everything to the connection string's owner, so they are dropped here rather than
// demanded away from the server's .env.
const psqlUrl = (() => {
  try {
    const u = new URL(url);
    for (const key of [...u.searchParams.keys()]) u.searchParams.delete(key);
    return u.toString();
  } catch {
    return url;
  }
})();
if (!existsSync(MIGRATIONS)) fail(1, `migrations directory not found at ${MIGRATIONS}`);

const psql = (sql, quiet = false) => execFileSync('psql', [psqlUrl, '-qtA', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
  encoding: 'utf8',
  // A fresh database has no ledger table, and psql says so on stderr. That is the answer, not a fault.
  stdio: ['ignore', 'pipe', quiet ? 'ignore' : 'inherit'],
}).trim();

let applied = new Set();
let hasLedger = true;
try {
  psql('SELECT 1');
} catch (e) {
  fail(1, `the database did not answer: ${String(e.message || e).split('\n')[0]}`);
}
try {
  const out = psql(`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`, true);
  applied = new Set(out.split('\n').filter(Boolean));
} catch (e) {
  // Only a missing ledger means "no release has touched this database". Any other failure - a bad
  // credential, a dropped connection, a timeout - is a check that did not run, and treating it as a
  // fresh database would wave a contract migration through with the slots still serving.
  if (/does not exist/.test(String(e.stderr ?? e.message ?? ''))) hasLedger = false;
  else fail(1, `the migration ledger could not be read: ${String(e.message || e).split('\n')[0]}`);
}

const all = readdirSync(MIGRATIONS, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();
const pending = all.filter((name) => !applied.has(name));

// A migration that ships a rollback.sql changes the shape in a way that cannot be undone by the previous
// image alone: those are the ones that need writes stopped while they run.
const contracts = pending.filter((name) => existsSync(join(MIGRATIONS, name, 'rollback.sql')));

let users = 0;
let positions = 0;
let unfingerprinted = 0;
let unverified = 0;
if (hasLedger) {
  const counts = psql(`SELECT (SELECT count(*) FROM users)::text || '\t' ||
                              (SELECT count(*) FROM positions)::text || '\t' ||
                              (SELECT count(*) FROM positions WHERE fingerprint IS NULL OR fingerprint = '')::text || '\t' ||
                              (SELECT count(*) FROM positions WHERE fingerprint LIKE 'unverified:v1:%')::text`);
  const [u, p, f, v] = counts.split('\t');
  users = Number(u); positions = Number(p); unfingerprinted = Number(f); unverified = Number(v);
}

const summary = {
  database: hasLedger ? 'existing' : 'fresh',
  users, positions, unfingerprinted, unverified,
  pending: pending.length,
  pendingContracts: contracts,
  window,
};

// The contract migration refuses to run while a row has no fingerprint, and an expand-key release that
// served traffic in that state could drop a distinct record for an instant that already has one. Stop
// before the migration rather than after it.
if (pending.includes('0025_position_identity_contract') && unfingerprinted > 0) {
  report(summary);
  fail(20, `${unfingerprinted} position row(s) have no fingerprint; 0025 refuses to run and inventing one would hide the write path that skipped it. Run scripts/db/refingerprint.mjs first.`);
}

if (pending.length === 0) {
  report(summary);
  exit(0, 'nothing to apply');
}

// A fresh database, or one with no application data, has nothing an unsafe migration could damage.
if (!hasLedger || (users === 0 && positions === 0)) {
  report(summary);
  exit(0, 'no application data: the pending set may run with the slots serving');
}

if (contracts.length > 0) {
  report(summary);
  if (window) exit(0, 'write window open: contract migrations may run');
  exit(10, `contract migration(s) pending on a database with data: ${contracts.join(', ')}`);
}

report(summary);
exit(0, 'only additive migrations are pending');

function report(s) {
  console.log(JSON.stringify(s, null, 2));
}
function exit(code, message) {
  console.log(`preflight: ${message}`);
  process.exit(code);
}
function fail(code, message) {
  console.error(`preflight: ${message}`);
  process.exit(code);
}

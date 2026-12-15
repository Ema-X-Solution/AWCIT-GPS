// What kind of identity every stored position has, and whether the count of unverified ones moved.
//
// After the cutover, an unverified:v1 identity may not be created by any write path: the prefix says a
// row's time source is unknown, and a record arriving now always knows its own. So the count is
// expected to stay flat, and this command prints it in a form a script can compare:
//
//   node scripts/db/identity-report.mjs --db postgresql://.../awcit
//   node scripts/db/identity-report.mjs --db ... --expect-unverified 100
//
// The second form exits non-zero when the count differs, which is the check to run either side of a
// deployment or a test that writes positions.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { isUnverifiedFingerprint } = require('@awcit/core');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};

const databaseUrl = arg('db');
if (!databaseUrl) throw new Error('--db is required');
const expected = arg('expect-unverified', null);

process.env.DATABASE_URL = databaseUrl;
const { createPrisma } = require('@awcit/db');
const prisma = createPrisma();

// The kinds are decided by the shape of the stored value, in one pass, and they do not overlap:
//   v2            a v2 identity: the "v2:" prefix and 64 lowercase hex characters. What the ingest
//                 writes today. Without this kind every row written after the change would have been
//                 reported as malformed, which is a false alarm in a monitoring command.
//   verified      a v1 content hash: 64 lowercase hex characters and nothing else. Rows written before
//                 v2, still valid, still recognised by the writer.
//   unverified    an unverified:v1 identity: the prefix and a 64-character digest.
//   unverifiable  no content hash at all: NULL, or the literal 'legacy' written before the column
//                 existed. Nothing can ever prove these, which is not the same as "not proven yet".
//   malformed     anything else: a truncated hash, an unknown prefix, a stray value. It is not counted
//                 as verified on the strength of being "not legacy and not unverified".
const [row] = await prisma.$queryRawUnsafe(`
  SELECT count(*)::int AS total,
         count(*) FILTER (WHERE fingerprint ~ '^v2:[0-9a-f]{64}$')::int AS "v2",
         count(*) FILTER (WHERE fingerprint ~ '^[0-9a-f]{64}$')::int AS "verified",
         count(*) FILTER (WHERE fingerprint ~ '^unverified:v1:[0-9a-f]{64}$')::int AS "unverified",
         count(*) FILTER (WHERE fingerprint IS NULL OR fingerprint = 'legacy')::int AS "unverifiable",
         count(*) FILTER (WHERE fingerprint IS NOT NULL AND fingerprint <> 'legacy'
                            AND fingerprint !~ '^v2:[0-9a-f]{64}$'
                            AND fingerprint !~ '^[0-9a-f]{64}$'
                            AND fingerprint !~ '^unverified:v1:[0-9a-f]{64}$')::int AS "malformed",
         count(*) FILTER (WHERE device_time IS NULL)::int AS "noDeviceTime",
         count(*) FILTER (WHERE fingerprint LIKE 'unverified:v1:%' AND device_time IS NOT NULL)::int AS "unverifiedWithDeviceTime"
    FROM positions`);

// The prefix is checked here rather than trusted from the SQL above, so a value that merely looks like a
// versioned hash but is not one cannot pass as unverified either.
const prefixed = await prisma.$queryRawUnsafe(
  `SELECT fingerprint FROM positions WHERE fingerprint LIKE 'unverified:v1:%'`,
);
const malformedPrefixes = prefixed.filter((r) => !isUnverifiedFingerprint(r.fingerprint)).length;

const kinds = {
  v2: Number(row.v2),
  v2: Number(row.v2),
  verified: Number(row.verified),
  unverified: Number(row.unverified),
  unverifiable: Number(row.unverifiable),
  malformed: Number(row.malformed),
};

const report = {
  database: databaseUrl.replace(/^.*@/, ''),
  rows: Number(row.total),
  kinds,
  /** True when the four kinds account for every row: a row in none of them is a bug in this report. */
  kindsCoverEveryRow: kinds.v2 + kinds.verified + kinds.unverified + kinds.unverifiable + kinds.malformed === Number(row.total),
  v2: Number(row.v2),
  verified: Number(row.verified),
  unverified: Number(row.unverified),
  unverifiable: Number(row.unverifiable),
  rowsWithoutDeviceTime: Number(row.noDeviceTime),
  unverifiedWithDeviceTime: Number(row.unverifiedWithDeviceTime),
  malformedUnverified: kinds.malformed,
};
await prisma.$disconnect();
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (kinds.malformed > 0 || malformedPrefixes > 0) process.exitCode = 3;
if (!report.kindsCoverEveryRow) process.exitCode = 5;
if (expected !== null && Number(expected) !== report.unverified) {
  process.stderr.write(`unverified identities moved: expected ${expected}, found ${report.unverified}\n`);
  process.exitCode = 4;
}

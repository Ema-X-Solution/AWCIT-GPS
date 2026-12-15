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

const [row] = await prisma.$queryRawUnsafe(`
  SELECT count(*)::int AS total,
         count(*) FILTER (WHERE fingerprint IS NULL)::int AS "nullIdentity",
         count(*) FILTER (WHERE fingerprint = 'legacy')::int AS "legacyIdentity",
         count(*) FILTER (WHERE fingerprint LIKE 'unverified:v1:%')::int AS "unverified",
         count(*) FILTER (WHERE fingerprint IS NOT NULL AND fingerprint <> 'legacy'
                            AND fingerprint NOT LIKE 'unverified:v1:%')::int AS "verified",
         count(*) FILTER (WHERE device_time IS NULL)::int AS "noDeviceTime",
         count(*) FILTER (WHERE fingerprint LIKE 'unverified:v1:%' AND device_time IS NOT NULL)::int AS "unverifiedWithDeviceTime"
    FROM positions`);

// The prefix is checked here rather than trusted from the LIKE above, so a value that merely starts
// with the text but is not a versioned hash cannot pass as one.
const prefixed = await prisma.$queryRawUnsafe(
  `SELECT fingerprint FROM positions WHERE fingerprint LIKE 'unverified:v1:%'`,
);
const malformed = prefixed.filter((r) => !isUnverifiedFingerprint(r.fingerprint)
  || !/^[0-9a-f]{64}$/.test(r.fingerprint.slice('unverified:v1:'.length))).length;

const report = {
  database: databaseUrl.replace(/^.*@/, ''),
  rows: Number(row.total),
  verified: Number(row.verified),
  unverified: Number(row.unverified),
  legacyIdentity: Number(row.legacyIdentity),
  nullIdentity: Number(row.nullIdentity),
  rowsWithoutDeviceTime: Number(row.noDeviceTime),
  unverifiedWithDeviceTime: Number(row.unverifiedWithDeviceTime),
  malformedUnverified: malformed,
};
await prisma.$disconnect();
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (malformed > 0) process.exitCode = 3;
if (expected !== null && Number(expected) !== report.unverified) {
  process.stderr.write(`unverified identities moved: expected ${expected}, found ${report.unverified}\n`);
  process.exitCode = 4;
}

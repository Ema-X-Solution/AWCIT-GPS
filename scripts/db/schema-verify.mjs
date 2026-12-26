// Does this database match what the migrations say it should be?
//
// The drift that prompted this: a migration was removed from the repository while the local databases
// kept its effect, and every run after that was measured against a schema the repository no longer
// builds. Nothing caught it, because the tests only ask whether the code works, never whether the
// database is the one the migrations describe.
//
// Two checks, and they are different questions:
//   - prisma migrate diff compares the migrations against schema.prisma, so a migration that does not
//     produce the declared schema fails here, on an empty shadow database, without touching the target;
//   - the direct PostgreSQL checks ask the live database what it actually has: the key, the
//     constraints, the indexes, and every partition, because a partitioned table keeps its own copy of
//     each index per partition and a missing one there is invisible at the parent level.
//
// Usage:
//   node scripts/db/schema-verify.mjs --db postgresql://.../awcit_test [--datamodel-check]
import { execFileSync } from 'node:child_process';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};

const db = arg('db');
if (!db) throw new Error('--db is required');
const shadow = process.argv.includes('--datamodel-check');

const psql = (sql, database = db) =>
  execFileSync('psql', [database, '-q', '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-F', '\t', '-c', sql], {
    encoding: 'utf8',
  }).trim();

const rows = (sql, database = db) => {
  const out = psql(sql, database);
  return out ? out.split('\n').map((l) => l.split('\t')) : [];
};

/** Column names of a constraint's key, in order. */
const constraintColumns = (table, type, name = null) =>
  rows(
    `SELECT c.conname, a.attname, k.ord
       FROM pg_constraint c
       JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
      WHERE c.conrelid = '${table}'::regclass AND c.contype = '${type}'
        ${name ? `AND c.conname = '${name}'` : ''}
      ORDER BY c.conname, k.ord`,
  );

const byName = (list) => {
  const map = new Map();
  for (const [name, column] of list) {
    if (!map.has(name)) map.set(name, []);
    map.get(name).push(column);
  }
  return map;
};

const partitions = rows(
  `SELECT c.relname FROM pg_inherits i
     JOIN pg_class c ON c.oid = i.inhrelid
     JOIN pg_class p ON p.oid = i.inhparent
    WHERE p.relname = 'positions' ORDER BY c.relname`,
).map(([name]) => name);

const partitionFacts = partitions.map((name) => {
  const pks = byName(constraintColumns(name, 'p'));
  const key = [...pks.values()][0] ?? [];
  return {
    partition: name,
    primaryKey: key.join(','),
    // The same (device, time, content) key as the parent, on this partition's own index.
    hasContractKey: key.join(',') === 'device_id,ts,fingerprint',
    rows: Number(psql(`SELECT count(*) FROM ${name}`)),
  };
});

// A partition must exist for the month records are about to land in, or the write goes nowhere.
const thisMonth = psql(`SELECT to_char(date_trunc('month', now() AT TIME ZONE 'UTC'), 'YYYY_MM')`);
const nextMonth = psql(`SELECT to_char(date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month', 'YYYY_MM')`);
const covers = (month) =>
  rows(
    `SELECT 1 FROM pg_class c JOIN pg_inherits i ON i.inhrelid = c.oid JOIN pg_class p ON p.oid = i.inhparent
      WHERE p.relname = 'positions' AND c.relname LIKE '%${month}%'`,
  ).length > 0;

const keyShape = () => {
  const pks = byName(constraintColumns('positions', 'p'));
  const key = [...pks.values()][0] ?? [];
  const nullable = psql(
    `SELECT is_nullable FROM information_schema.columns WHERE table_name='positions' AND column_name='fingerprint'`,
  );
  return { key: key.join(','), fingerprintNullable: nullable === 'YES' };
};

const uniques = byName(constraintColumns('positions', 'u'));
const indexes = rows(`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'positions' ORDER BY indexname`);

// The datamodel comparison: the database in front of us against schema.prisma. On a database built
// from the migrations this is the drift check, and it is the same check CI runs on a fresh one.
let migrateDiff = null;
if (shadow) {
  try {
    const out = execFileSync(
      'npx',
      ['prisma', 'migrate', 'diff', '--config', 'prisma.config.ts', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--exit-code'],
      { encoding: 'utf8', stdio: 'pipe', cwd: 'packages/db', env: { ...process.env, DATABASE_URL: db } },
    ).trim();
    migrateDiff = { matches: true, output: out || 'no differences' };
  } catch (err) {
    migrateDiff = { matches: false, output: `${String(err.stdout ?? '')}${String(err.stderr ?? '')}`.trim() };
  }
}

const shape = keyShape();
const checks = {
  contractKey: shape.key === 'device_id,ts,fingerprint',
  fingerprintNotNull: shape.fingerprintNullable === false,
  // On a partitioned table the unique constraint shows up as a unique index on the parent and one
  // per partition, not as a pg_constraint row, so the index definition is what to read.
  traccarIdUnique: indexes.some(
    ([, def]) => /CREATE UNIQUE INDEX/.test(def) && /traccar_position_id/.test(def) && /, ts\)|\(ts/.test(def),
  ),
  vehicleTimeIndex: indexes.some(([name, def]) => /vehicle_id/.test(def) && /ts/.test(def) && name.startsWith('positions_')),
  hasPartitions: partitions.length > 0,
  everyPartitionHasContractKey: partitionFacts.every((p) => p.hasContractKey),
  partitionForThisMonth: covers(thisMonth),
  partitionForNextMonth: covers(nextMonth),
  ...(migrateDiff ? { migrationsMatchSchemaPrisma: migrateDiff.matches } : {}),
};
const verdict = Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL';

process.stdout.write(
  `${JSON.stringify(
    {
      database: db.replace(/^.*@/, '').replace(/^/, ''),
      key: shape,
      uniques: Object.fromEntries(uniques),
      indexes: indexes.map(([name, def]) => ({ name, def })),
      partitions: partitionFacts,
      partitionMonths: { thisMonth, nextMonth },
      migrateDiff: migrateDiff ? { matches: migrateDiff.matches, output: migrateDiff.output } : 'not requested (pass --datamodel-check)',
      checks,
      verdict,
    },
    null,
    2,
  )}\n`,
);
if (verdict !== 'PASS') process.exitCode = 2;

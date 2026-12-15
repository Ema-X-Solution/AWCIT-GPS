// Project the protocol registry into the database, and audit the rows that are already there.
//
// packages/protocols is the source of truth. The `protocols` and `device_models` tables are a
// projection of it: this script writes them, and it reports every row that disagrees with the
// registry as drift rather than trusting it. Running it twice in a row changes nothing the second
// time, which is what makes it safe to run on every deploy.
//
//   node scripts/db/sync-protocols.mjs --db <url>            report only, writes nothing
//   node scripts/db/sync-protocols.mjs --db <url> --apply    write the projection
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(repoRoot, 'package.json'));
const { PROTOCOLS, validateRegistry } = require('@awcit/protocols');
const { createPrisma } = require('@awcit/db');

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const dbArg = args[args.indexOf('--db') + 1];
if (dbArg && !dbArg.startsWith('postgres')) throw new Error('--db needs a postgres URL');
if (dbArg) process.env.DATABASE_URL = dbArg;

/** The hash covers exactly the fields the table stores, so a hand-edited row cannot pass as synced. */
const hashOf = (p) =>
  createHash('sha256')
    .update(
      JSON.stringify({
        id: p.id,
        name: p.name,
        manufacturer: p.manufacturer,
        decoder: p.decoder,
        defaultRoute: p.defaultRoute,
        listenerKind: p.listener.kind,
        listenerPort: p.listener.port,
        listenerPublic: p.listener.public,
        identifierType: p.identifierType,
      }),
    )
    .digest('hex');

const problems = validateRegistry();
if (problems.length > 0) {
  console.error('the registry itself is inconsistent, nothing written:');
  for (const p of problems) console.error('  - ' + p);
  process.exit(2);
}

const prisma = createPrisma();
const drift = [];
let written = 0;

try {
  for (const p of PROTOCOLS) {
    const want = {
      name: p.name,
      manufacturer: p.manufacturer,
      decoder: p.decoder,
      defaultRoute: p.defaultRoute,
      listenerKind: p.listener.kind,
      listenerPort: p.listener.port,
      listenerPublic: p.listener.public,
      identifierType: p.identifierType,
      registryHash: hashOf(p),
    };
    const have = await prisma.protocol.findUnique({ where: { id: p.id } });
    if (!have) {
      drift.push({ kind: 'missing-protocol', id: p.id, detail: 'not in the table' });
      if (apply) {
        await prisma.protocol.create({ data: { id: p.id, ...want } });
        written++;
      }
    } else if (have.registryHash !== want.registryHash) {
      const changed = Object.keys(want).filter((k) => have[k] !== want[k]);
      drift.push({ kind: 'protocol-drift', id: p.id, detail: `differs in ${changed.join(', ')}` });
      if (apply) {
        await prisma.protocol.update({ where: { id: p.id }, data: want });
        written++;
      }
    }
    for (const m of p.models) {
      const row = await prisma.deviceModelCatalog.findUnique({
        where: { protocolId_manufacturer_model: { protocolId: p.id, manufacturer: m.manufacturer, model: m.model } },
      });
      if (!row) {
        drift.push({ kind: 'missing-model', id: `${p.id}/${m.manufacturer}/${m.model}`, detail: 'not in the catalog' });
        if (apply) {
          await prisma.deviceModelCatalog.create({
            data: { protocolId: p.id, manufacturer: m.manufacturer, model: m.model, notes: m.notes ?? null },
          });
          written++;
        }
      }
    }
  }

  // Rows the registry does not know about. These are reported, never deleted: something may be using
  // them, and a protocol the code no longer ships is a decision for a person.
  const known = new Set(PROTOCOLS.map((p) => p.id));
  for (const row of await prisma.protocol.findMany()) {
    if (!known.has(row.id)) drift.push({ kind: 'unknown-protocol', id: row.id, detail: 'in the table, not in the registry' });
  }
  for (const row of await prisma.deviceModelCatalog.findMany()) {
    const entry = PROTOCOLS.find((p) => p.id === row.protocolId);
    const knownModel = entry?.models.some((m) => m.manufacturer === row.manufacturer && m.model === row.model);
    if (entry && !knownModel) {
      drift.push({
        kind: 'unknown-model',
        id: `${row.protocolId}/${row.manufacturer}/${row.model}`,
        detail: 'in the catalog, not in the registry',
      });
    }
  }

  const report = {
    mode: apply ? 'apply' : 'dry-run',
    protocols: PROTOCOLS.length,
    models: PROTOCOLS.reduce((n, p) => n + p.models.length, 0),
    drift: drift.length,
    written,
    driftRows: drift,
  };
  console.log(JSON.stringify(report, null, 2));
  if (!apply && drift.length > 0) {
    console.error('drift found; run again with --apply to write the projection');
  }
} finally {
  await prisma.$disconnect();
}

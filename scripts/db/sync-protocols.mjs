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
import { catalogKey } from './import-device-catalog.mjs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(repoRoot, 'package.json'));
const { PROTOCOLS, portInventory, validateRegistry } = require('@awcit/protocols');
const { createPrisma } = require('@awcit/db');

const args = process.argv.slice(2);
const apply = args.includes('--apply');
// Only read a value when the flag is actually there: `--apply` alone used to be taken as the value of
// a missing `--db`, so the one command that writes the projection refused to run without a URL.
const dbIndex = args.indexOf('--db');
// `--db` without a value must stop the command, not fall back to DATABASE_URL: the flag being there
// is the operator naming a database, and silently writing the projection somewhere else is the one
// mistake this script cannot take back. Checked before anything opens a connection.
if (dbIndex >= 0) {
  const value = args[dbIndex + 1];
  if (!value || !value.startsWith('postgres')) throw new Error('--db needs a postgres URL');
  process.env.DATABASE_URL = value;
}

/**
 * The hash covers exactly the fields the table stores.
 *
 * It is computed from the row as it is in the database, not only from the registry: hashing the
 * registry entry and comparing it to a stored copy of itself cannot see a hand-edited row, because a
 * hand edit leaves the old hash in place. Reading the row back and hashing that is what makes an
 * edited `lifecycle` or a changed port show up as drift.
 */
const hashFields = (f) =>
  createHash('sha256')
    .update(
      JSON.stringify({
        id: f.id,
        name: f.name,
        manufacturer: f.manufacturer,
        decoder: f.decoder,
        defaultRoute: f.defaultRoute,
        listenerKind: f.listenerKind,
        listenerPort: f.listenerPort,
        listenerPublic: f.listenerPublic,
        identifierType: f.identifierType,
        lifecycle: f.lifecycle,
        transports: f.transports,
        defaultPort: f.defaultPort,
        commands: f.commands,
        hasOverlay: f.hasOverlay,
      }),
    )
    .digest('hex');

/**
 * The technical fields this script owns. `operational_status` and its audit columns are deliberately
 * absent: they are an operator's decision, and a release that reset them would switch a protocol back
 * on (or off) behind the person who decided. The hash below covers exactly this list, so a row whose
 * operational status was changed by hand is not reported as drift either.
 */
/** The registry entry as the table stores it. */
/**
 * The protocols that are switched on when the row is first created.
 *
 * Named one by one, not derived from a lifecycle: a protocol that arrives with a release is a
 * definition, and the column's default (`suspended`) is what it gets. These two were live in the
 * deployment before operational status existed, so a fresh install has to end up in the same state
 * the upgrade produces - and no other protocol is ever switched on by a deploy.
 */
const PROVISIONED_ACTIVE = new Set(['teltonika', 'gt06']);

/** The registry entry as the table stores it. */
const wantOf = (p) => ({
  name: p.name,
  manufacturer: p.manufacturer,
  decoder: p.decoder,
  defaultRoute: p.defaultRoute,
  listenerKind: p.listener.kind,
  listenerPort: p.listener.port,
  listenerPublic: p.listener.public,
  identifierType: p.identifierType,
  lifecycle: p.lifecycle,
  transports: p.transports.join(','),
  defaultPort: p.defaultPort,
  commands: { data: [...p.commands.data], text: [...p.commands.text] },
  hasOverlay: p.hasOverlay,
});

/** The row as the database holds it, in the same shape, so the two hashes are comparable. */
const haveOf = (row) => ({
  name: row.name,
  manufacturer: row.manufacturer,
  decoder: row.decoder,
  defaultRoute: row.defaultRoute,
  listenerKind: row.listenerKind,
  listenerPort: row.listenerPort,
  listenerPublic: row.listenerPublic,
  identifierType: row.identifierType,
  lifecycle: row.lifecycle,
  transports: row.transports,
  defaultPort: row.defaultPort,
  commands: { data: row.commands?.data ?? [], text: row.commands?.text ?? [] },
  hasOverlay: row.hasOverlay,
});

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
    const want = wantOf(p);
    const row = await prisma.protocol.findUnique({ where: { id: p.id } });
    if (!row) {
      drift.push({ kind: 'missing-protocol', id: p.id, detail: 'not in the table' });
      if (apply) {
        await prisma.protocol.create({
          data: {
            id: p.id,
            ...want,
            registryHash: hashFields(want),
            // Insert only: an existing row keeps whatever an operator decided.
            ...(PROVISIONED_ACTIVE.has(p.id) ? { operationalStatus: 'active' } : {}),
          },
        });
        written++;
      }
    } else if (hashFields(haveOf(row)) !== hashFields(want)) {
      const have = haveOf(row);
      const changed = Object.keys(want).filter((k) =>
        want[k] && typeof want[k] === 'object'
          ? JSON.stringify(have[k]) !== JSON.stringify(want[k])
          : have[k] !== want[k],
      );
      drift.push({ kind: 'protocol-drift', id: p.id, detail: `differs in ${changed.join(', ')}` });
      if (apply) {
        await prisma.protocol.update({ where: { id: p.id }, data: { ...want, registryHash: hashFields(want) } });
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
          // A curated row carries the same three facts an imported one does: the name it is shown
          // under, and the key an import would find it by. Without them the row would collide with
          // the published list instead of being adopted by it (migration 0036).
          const displayName = `${m.manufacturer} ${m.model}`;
          await prisma.deviceModelCatalog.create({
            data: {
              protocolId: p.id,
              manufacturer: m.manufacturer,
              model: m.model,
              displayName,
              catalogKey: catalogKey(displayName, p.id),
              notes: m.notes ?? null,
            },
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
  // Only the rows a person wrote down are the registry's to check. The published device list is
  // imported from Traccar's own page (2 192 rows) and is not the registry's business: reporting it as
  // drift on every deploy would bury the drift that matters.
  for (const row of await prisma.deviceModelCatalog.findMany({ where: { source: 'overlay' } })) {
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

  const byLifecycle = PROTOCOLS.reduce((acc, p) => ({ ...acc, [p.lifecycle]: (acc[p.lifecycle] ?? 0) + 1 }), {});
  const report = {
    mode: apply ? 'apply' : 'dry-run',
    protocols: PROTOCOLS.length,
    models: PROTOCOLS.reduce((n, p) => n + p.models.length, 0),
    byLifecycle,
    // Every port this system listens on, from the registry: the inventory a conflict is decided on.
    ports: portInventory(),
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

// The published device list, imported into `device_models`.
//
// Traccar's protocol source says what a protocol is; it says nothing about which model speaks it. The
// project publishes that mapping as a table on https://www.traccar.org/devices/, and
// `docs/protocols/traccar-devices.tsv` is that table, parsed by a person and checked in
// (scripts/db/import-traccar-devices.mjs). This script moves that file into the database, where the
// activation screen can search it, and links each row to the protocol it was published under.
//
// Three things it will not invent, because a wrong one becomes a wrong protocol suggestion:
//
//   - a manufacturer. The published list has no company column. A brand is recorded only when
//     `docs/protocols/device-manufacturers.tsv` names the company and its source; every other row
//     keeps an empty manufacturer and the screen shows it as unresolved.
//   - a protocol. A published row whose protocol is not in `protocols` is imported with no link and
//     reported, never matched to something similar.
//   - an availability. A row is registrable only when its protocol's lifecycle says so; that is read
//     from `protocols` at read time by the API, not frozen into the row.
//
// Running it twice changes nothing the second time: rows are keyed by (published name, protocol), so
// a second run finds every row already there. Existing curated rows (source `overlay`) are adopted
// rather than overwritten: their notes and their source stay, because a person wrote them down.
//
//   node scripts/db/import-device-catalog.mjs --db <url>              report only, writes nothing
//   node scripts/db/import-device-catalog.mjs --db <url> --apply      write the rows
//   node scripts/db/import-device-catalog.mjs --check                 compare the database with the file
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(repoRoot, 'package.json'));

export const DEVICE_LIST_URL = 'https://www.traccar.org/devices/';
export const DEVICE_FILE = path.join(repoRoot, 'docs/protocols/traccar-devices.tsv');
export const MANUFACTURER_FILE = path.join(repoRoot, 'docs/protocols/device-manufacturers.tsv');

/** The lifecycles in which a protocol can be used to register a device. Mirrors packages/protocols. */
export const REGISTRABLE_LIFECYCLES = ['enabled', 'tested', 'verified'];

/** A TSV with a header row into objects. Blank lines and comments (`#`) are skipped. */
export function parseTsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  const [header, ...rest] = lines;
  if (!header) return [];
  const columns = header.split('\t').map((c) => c.trim());
  return rest.map((line) => {
    const cells = line.split('\t');
    return Object.fromEntries(columns.map((c, i) => [c, (cells[i] ?? '').trim()]));
  });
}

/**
 * The manufacturer table: a brand token, the company it belongs to, and where that was read.
 *
 * A row without a source is refused here rather than trusted later: the whole point of the table is
 * that a name in it was checked by someone, and an entry nobody can check is the guess this file
 * exists to avoid.
 */
export function parseManufacturers(text) {
  const rows = parseTsv(text);
  const table = [];
  for (const row of rows) {
    const token = row.token ?? '';
    const manufacturer = row.manufacturer ?? '';
    const sourceUrl = row.source_url ?? '';
    if (!token || !manufacturer) throw new Error(`manufacturer row without a token or a name: ${JSON.stringify(row)}`);
    if (!/^https?:\/\//.test(sourceUrl)) throw new Error(`manufacturer "${token}" has no source url`);
    table.push({ token, manufacturer, sourceUrl, note: row.note ?? '' });
  }
  // Longest token first, so "Digital Matter" wins over a shorter token that also matches its start,
  // and "WanwayTech" over "WanWay" when both would match.
  return table.sort((a, b) => b.token.length - a.token.length || a.token.localeCompare(b.token));
}

/**
 * The company that makes a device, from the brand token its published name starts with.
 *
 * The match is on a word boundary: "Teltonika" matches "Teltonika FMB920" and not "TeltonikaX", and a
 * name that is only the token ("Seeworld") matches itself. No match is an empty answer, not a guess:
 * the caller stores nothing and the screen shows the row as unresolved.
 */
export function resolveManufacturer(name, table) {
  const wanted = name.trim().toLowerCase();
  for (const entry of table) {
    const token = entry.token.toLowerCase();
    if (wanted === token || wanted.startsWith(`${token} `)) {
      return { manufacturer: entry.manufacturer, sourceUrl: entry.sourceUrl, token: entry.token };
    }
  }
  return null;
}

/** The row's identity: the published name, lower-cased and space-normalized, plus its protocol. */
export function catalogKey(displayName, protocolId) {
  return `${displayName.trim().replace(/\s+/g, ' ').toLowerCase()}|${protocolId ?? ''}`;
}

/**
 * What the import would write, computed without a database.
 *
 * `knownProtocols` is a Map of protocol id to lifecycle, read from the `protocols` table. A published
 * protocol that is not in it is reported and left unlinked; the row still exists, because hiding a
 * published device would be a worse lie than showing it as unavailable.
 */
export function buildCatalogRows({ devices, manufacturers, knownProtocols, sourceUrl = DEVICE_LIST_URL }) {
  const rows = [];
  const unknownProtocols = new Set();
  let resolved = 0;
  let unresolved = 0;
  let withoutProtocol = 0;
  let registrable = 0;
  const unresolvedNames = [];

  for (const device of devices) {
    const name = (device.device ?? '').trim();
    if (!name) continue;
    const publishedProtocol = (device.protocol ?? '').trim();
    const protocolId = publishedProtocol && knownProtocols.has(publishedProtocol) ? publishedProtocol : null;
    if (publishedProtocol && !protocolId) unknownProtocols.add(publishedProtocol);
    if (!protocolId) withoutProtocol += 1;

    const brand = resolveManufacturer(name, manufacturers);
    if (brand) resolved += 1;
    else {
      unresolved += 1;
      if (unresolvedNames.length < 12) unresolvedNames.push(name);
    }

    // The model is the published name without the brand in front of it; without a brand the whole
    // name is the model, because trimming a token nobody has confirmed would be the same guess.
    const model = brand ? name.slice(brand.token.length).trim() || name : name;
    const lifecycle = protocolId ? knownProtocols.get(protocolId) : null;
    if (protocolId && REGISTRABLE_LIFECYCLES.includes(lifecycle)) registrable += 1;

    rows.push({
      displayName: name,
      manufacturer: brand?.manufacturer ?? null,
      model,
      protocolId,
      source: 'traccar-devices',
      sourceUrl,
      catalogKey: catalogKey(name, protocolId),
      publishedProtocol: publishedProtocol || null,
      lifecycle,
      registrable: Boolean(protocolId && REGISTRABLE_LIFECYCLES.includes(lifecycle)),
    });
  }

  const keys = new Set();
  for (const row of rows) {
    if (keys.has(row.catalogKey)) throw new Error(`the published list has two rows for "${row.displayName}" under the same protocol`);
    keys.add(row.catalogKey);
  }

  return {
    rows,
    report: {
      publishedRows: rows.length,
      manufacturerResolved: resolved,
      manufacturerUnresolved: unresolved,
      manufacturerUnresolvedExamples: unresolvedNames,
      rowsWithoutProtocol: withoutProtocol,
      unknownProtocols: [...unknownProtocols].sort(),
      registrableRows: registrable,
    },
  };
}

/**
 * The row's columns, and nothing else.
 *
 * The computed row also carries facts the import needs to report and the table does not store
 * (`publishedProtocol`, `lifecycle`, `registrable`). Handing the whole object to Prisma made it
 * refuse the write for an unknown argument, so the columns are named here once.
 */
export function columnsOf(row) {
  return {
    displayName: row.displayName,
    manufacturer: row.manufacturer,
    model: row.model,
    protocolId: row.protocolId,
    source: row.source,
    sourceUrl: row.sourceUrl,
    catalogKey: row.catalogKey,
  };
}

/**
 * Whether the database still disagrees with the published list.
 *
 * A report that prints a difference and exits 0 is a report a deploy reads as success: the step would
 * pass while the catalog was missing rows, and the screen would ship with six models in it. `--check`
 * exits non-zero when this is true, and nothing in that mode writes.
 */
export function hasDrift(summary) {
  return summary.toInsert + summary.toUpdate + summary.toAdopt > 0;
}

/**
 * What to do with one computed row, given the row the database already holds under the same key.
 *
 * `overlay` rows are the models a person wrote down in packages/protocols. When the published list
 * names the same device, the curated row is adopted: its notes and its source stay, and only the
 * facts the published list adds (a display name, a source url) are filled in.
 */
export function planRow(row, existing) {
  if (!existing) return { action: 'insert', data: columnsOf(row) };
  if (existing.source === 'overlay') {
    const data = {};
    if (!existing.displayName) data.displayName = row.displayName;
    if (!existing.sourceUrl) data.sourceUrl = row.sourceUrl;
    return Object.keys(data).length ? { action: 'adopt', data } : { action: 'unchanged' };
  }
  const changed =
    existing.manufacturer !== row.manufacturer ||
    existing.model !== row.model ||
    existing.displayName !== row.displayName ||
    existing.sourceUrl !== row.sourceUrl ||
    (existing.protocolId ?? null) !== row.protocolId;
  return changed
    ? { action: 'update', data: { manufacturer: row.manufacturer, model: row.model, displayName: row.displayName, sourceUrl: row.sourceUrl, protocolId: row.protocolId } }
    : { action: 'unchanged' };
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const check = args.includes('--check');
  const dbIndex = args.indexOf('--db');
  if (dbIndex >= 0) {
    const value = args[dbIndex + 1];
    if (!value || !value.startsWith('postgres')) throw new Error('--db needs a postgres URL');
    process.env.DATABASE_URL = value;
  }
  if (!apply && !check && dbIndex < 0) throw new Error('name a database with --db, or pass --check');

  const { createPrisma } = require('@awcit/db');
  const prisma = createPrisma();
  try {
    const protocols = await prisma.protocol.findMany({ select: { id: true, lifecycle: true } });
    const knownProtocols = new Map(protocols.map((p) => [p.id, p.lifecycle]));

    const devices = parseTsv(readFileSync(DEVICE_FILE, 'utf8'));
    const manufacturers = parseManufacturers(readFileSync(MANUFACTURER_FILE, 'utf8'));
    const { rows, report } = buildCatalogRows({ devices, manufacturers, knownProtocols });

    const existing = await prisma.deviceModelCatalog.findMany({
      select: { id: true, catalogKey: true, source: true, notes: true, displayName: true, sourceUrl: true, manufacturer: true, model: true, protocolId: true },
    });
    const byKey = new Map(existing.map((row) => [row.catalogKey, row]));

    const plan = { insert: [], update: [], adopt: [], unchanged: 0 };
    for (const row of rows) {
      const decision = planRow(row, byKey.get(row.catalogKey));
      if (decision.action === 'unchanged') plan.unchanged += 1;
      else plan[decision.action].push({ row, data: decision.data, id: byKey.get(row.catalogKey)?.id });
    }

    const orphans = existing.filter((row) => row.source === 'overlay' && !rows.some((r) => r.catalogKey === row.catalogKey));

    const summary = {
      database: 'app',
      mode: apply ? 'apply' : check ? 'check' : 'report',
      ...report,
      existingRows: existing.length,
      toInsert: plan.insert.length,
      toUpdate: plan.update.length,
      toAdopt: plan.adopt.length,
      unchanged: plan.unchanged,
      curatedRowsNotInPublishedList: orphans.length,
      curatedRowsNotInPublishedListNames: orphans.slice(0, 12).map((r) => r.displayName),
    };

    if (apply) {
      let written = 0;
      for (const item of plan.insert) {
        await prisma.deviceModelCatalog.create({ data: item.data });
        written += 1;
      }
      for (const item of [...plan.update, ...plan.adopt]) {
        await prisma.deviceModelCatalog.update({ where: { id: item.id }, data: item.data });
        written += 1;
      }
      summary.written = written;
    }

    console.log(JSON.stringify(summary, null, 2));
    if (check && hasDrift(summary)) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

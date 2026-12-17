// Draft manifests for a batch of protocols, from facts the catalog proves.
//
//   node scripts/protocols/generate-manifests.mjs --batch batch.txt            write drafts
//   node scripts/protocols/generate-manifests.mjs --batch batch.txt --check    report only
//
// The output is a *draft*: id, decoder, route, allocated port and lifecycle. Everything the catalog
// cannot prove - the manufacturer, the display name, the models, the identity rule as evidence - is
// left empty on purpose, and `_todo` lists it. A draft is written to `packages/protocols/protocols.drafts`
// and never to the directory the package loads: the loader reads every .json there and refuses to build
// on an invalid one, so a half-filled manifest in the live directory would break the release rather
// than wait for a person.
//
// Moving a draft into `packages/protocols/protocols/` is the human step. It is also where the manifest
// is checked again, by `validateManifest`, in the same run that builds the package.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(repoRoot, 'package.json'));
const { TRACCAR_CATALOG, PROTOCOLS, allocatePorts, DEFAULT_BAND, DEFAULT_RESERVED_PORTS } = require('@awcit/protocols');

const args = process.argv.slice(2);
const value = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};
const batchPath = value('--batch');
if (!batchPath) {
  console.error('usage: generate-manifests.mjs --batch <file> [--check] [--out <dir>]');
  process.exit(2);
}
const check = args.includes('--check');
const outDir = path.resolve(repoRoot, value('--out') ?? 'packages/protocols/protocols.drafts');

/** One protocol id per line; `#` starts a comment; blank lines are ignored. */
const ids = readFileSync(path.resolve(repoRoot, batchPath), 'utf8')
  .split('\n')
  .map((line) => line.replace(/#.*$/, '').trim())
  .filter(Boolean);

if (ids.length === 0) {
  console.error('the batch file names no protocols');
  process.exit(2);
}

const catalog = new Map(TRACCAR_CATALOG.map((entry) => [entry.id, entry]));
const unknown = ids.filter((id) => !catalog.has(id));
if (unknown.length > 0) {
  console.error(`not in the Traccar catalog: ${unknown.join(', ')}`);
  process.exit(2);
}

// What is already owned: every enabled protocol in the registry, plus every live manifest (a
// catalogued protocol still owns its port in this repository).
const taken = PROTOCOLS.filter((entry) => entry.enabled).map((entry) => ({ protocol: entry.id, port: entry.listener.port }));
const { ports, conflicts } = allocatePorts(
  ids.map((id) => ({ id, preferred: catalog.get(id).port })),
  { taken, reserved: DEFAULT_RESERVED_PORTS, band: DEFAULT_BAND },
);

const drafts = [];
for (const id of ids) {
  const entry = catalog.get(id);
  const port = ports[id];
  const transports = entry.transport;
  const draft = {
    id,
    name: '',
    manufacturer: '',
    decoder: 'traccar',
    route: 'gateway',
    listenerPort: port ?? entry.port,
    public: false,
    identifierType: 'imei',
    lifecycle: 'catalogued',
    _todo: [
      'name: the display name a person recognises',
      'manufacturer: not in the Traccar source',
      'models: the models we intend to support',
      `identifierType: prove the identifier rule against a decoded record (catalog says nothing about it)`,
    ],
    _catalog: {
      port: entry.port,
      transports: Object.entries(transports).filter(([, on]) => on).map(([name]) => name),
      commands: entry.commands.data,
    },
  };
  drafts.push(draft);
}

if (conflicts.length > 0) {
  console.error('conflicts:');
  for (const conflict of conflicts) console.error(`  ${conflict.id}: ${conflict.reason}`);
}

if (check) {
  for (const draft of drafts) {
    console.log(`${draft.id}: port ${draft.listenerPort}${conflicts.some((c) => c.id === draft.id) ? ' (CONFLICT)' : ''}`);
  }
  console.log(`${drafts.length} draft(s), ${conflicts.length} conflict(s); nothing written`);
  process.exit(conflicts.length > 0 ? 1 : 0);
}

mkdirSync(outDir, { recursive: true });
let written = 0;
for (const draft of drafts) {
  if (conflicts.some((c) => c.id === draft.id)) continue;
  const file = path.join(outDir, `${draft.id}.json`);
  if (existsSync(file)) {
    console.log(`${draft.id}: a draft already exists, left alone`);
    continue;
  }
  writeFileSync(file, JSON.stringify(draft, null, 2) + '\n');
  written++;
}
console.log(`${written} draft(s) written to ${path.relative(repoRoot, outDir)}; fill the _todo fields, then move each file to packages/protocols/protocols/`);
if (conflicts.length > 0) process.exit(1);

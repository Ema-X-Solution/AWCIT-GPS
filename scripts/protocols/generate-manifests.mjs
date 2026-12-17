// Draft manifests for a batch of protocols, and the deployment configuration that goes with them.
//
//   node scripts/protocols/generate-manifests.mjs --batch batch.txt            write drafts
//   node scripts/protocols/generate-manifests.mjs --batch batch.txt --check    report only
//   node scripts/protocols/generate-manifests.mjs --verify [--config <file>]   compare, write nothing
//
// The output is a *draft*: id, decoder, route, allocated port and lifecycle. Everything the catalog
// cannot prove - the manufacturer, the display name, the models, the identity rule - is left out on
// purpose, and `_todo` lists it. A draft is written to `packages/protocols/protocols.drafts` and never
// to the directory the package loads: the loader reads every .json there and refuses to build on an
// invalid one, so a half-filled manifest in the live directory would break the release rather than wait
// for a person.
//
// The deployment configuration is built from the whole repository, not from the batch: the live
// manifests plus the drafts already in the output directory plus this batch. A batch adds protocols; it
// never removes the ones already published, because the two mistakes that would cause - switching GT06
// off in Traccar, and dropping Teltonika from the readiness addresses - are outages, not typos.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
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
const check = args.includes('--check');
const verify = args.includes('--verify');
const liveDir = path.resolve(repoRoot, 'packages/protocols/protocols');
const outDir = path.resolve(repoRoot, value('--out') ?? 'packages/protocols/protocols.drafts');

// `--out` may name another scratch directory, and it may not name the live one. Refused even when asked
// for explicitly.
if (outDir === liveDir || outDir.startsWith(liveDir + path.sep)) {
  console.error(`refusing to write drafts into ${path.relative(repoRoot, liveDir)}: that directory is what the package loads`);
  process.exit(2);
}

/**
 * The manifests and drafts in a directory, and nothing else.
 *
 * A generated configuration is not a manifest, and a previous one is not either: both used to be read
 * as manifests, which put `undefined` in the port map and invented a protocol nobody asked for. So the
 * generated files are excluded by prefix, and any other file that is not a manifest - no id, no port -
 * stops the run instead of being half-read.
 */
const CATALOG_IDS = new Set(TRACCAR_CATALOG.map((entry) => entry.id));

const readManifests = (dir) => {
  if (!existsSync(dir)) return [];
  const manifests = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('deployment.')).sort()) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
    } catch (err) {
      throw new Error(`${file} is not valid JSON: ${err.message}`);
    }
    if (!parsed || typeof parsed.id !== 'string' || !parsed.id || !Number.isInteger(parsed.listenerPort)) {
      throw new Error(`${file} is neither a manifest nor a draft: it needs an id and a listenerPort`);
    }
    // A port outside the range is not a port, and an id the catalog does not know is not a protocol:
    // either would be carried into the configuration and only fail later, at a listener or a row.
    if (parsed.listenerPort < 1 || parsed.listenerPort > 65535) {
      throw new Error(`${file}: listenerPort ${parsed.listenerPort} is not a port`);
    }
    if (!CATALOG_IDS.has(parsed.id)) {
      throw new Error(`${file}: "${parsed.id}" is not a protocol in the Traccar catalog`);
    }
    if (manifests.some((m) => m.id === parsed.id)) {
      throw new Error(`${file}: ${parsed.id} is defined twice in this directory`);
    }
    manifests.push(parsed);
  }
  return manifests;
};

/** Which address the API measures for a protocol: ours lives on ingest, Traccar's on traccar. */
const probeHostFor = (manifest) => (manifest.decoder === 'awcit-ingest' ? 'ingest' : 'traccar');

/**
 * The deployment configuration for everything this repository knows about, in the shape the deployment
 * reads it. Live manifests first, then drafts, then the batch under construction.
 */
function buildDeployment(manifests, liveIds) {
  if (!liveIds || liveIds.size === 0) {
    // The live set decides what production publishes. An empty one used to mean "treat everything as
    // live", which would let a draft open a production port - the opposite of what this guard is for.
    throw new Error('the live manifest set is empty: refusing to build a deployment configuration that cannot tell approved from proposed');
  }
  const byId = new Map();
  for (const manifest of manifests) if (!byId.has(manifest.id)) byId.set(manifest.id, manifest);
  const all = [...byId.values()].sort((a, b) => a.listenerPort - b.listenerPort);

  // Publication and the production Traccar list are decisions about the live directory. A draft is a
  // proposal, and a draft someone edited to `public: true` by hand is still a proposal: it must not open
  // a production port or a production listener before it is reviewed and moved into the live directory.
  const live = all.filter((m) => liveIds.has(m.id));
  const published = live.filter((m) => m.public === true);
  // Traccar is told about a protocol only when this deployment publishes it. `tested` is a statement
  // about proof, not about deployment: a protocol proven in the lab and not published must not open a
  // listener inside the production gateway, which is what naming it here would do. The lab list below
  // is where a protocol that is not published belongs.
  const served = live.filter((m) => m.decoder === 'traccar' && m.public === true && m.lifecycle !== 'catalogued');
  const labServed = all.filter((m) => m.decoder === 'traccar');

  return {
    ports: Object.fromEntries(all.map((m) => [m.id, m.listenerPort])),
    deviceProbeHosts: all.map((m) => `${m.id}=${probeHostFor(m)}`).join(','),
    devicePublishedPorts: published.map((m) => String(m.listenerPort)).join(','),
    traccarEnabledProtocols: served.map((m) => `${m.id}:${m.listenerPort}`).join(','),
    traccarEnabledProtocolsForLab: labServed.map((m) => `${m.id}:${m.listenerPort}`).join(','),
  };
}

// --- --verify: the expected configuration against the one on disk, in both directions ------------
if (verify) {
  const configPath = path.resolve(repoRoot, value('--config') ?? path.join(outDir, 'deployment.generated.json'));
  if (!existsSync(configPath)) {
    console.error(`no deployment configuration at ${path.relative(repoRoot, configPath)}`);
    process.exit(2);
  }
  const actual = JSON.parse(readFileSync(configPath, 'utf8'));
  if (actual.superseded) {
    console.error('this configuration was superseded by a later run; it is not a result to check');
    process.exit(2);
  }
  // The configuration covers the live directory and the drafts waiting to move into it, which is what
  // the generator builds it from. The expected value is derived here, from the manifests alone, and then
  // compared with the file: a missing entry, an extra one and a duplicate are all findings, which a
  // one-directional check cannot see.
  // The drafts that belong to this configuration sit next to it.
  const draftsDir = path.dirname(configPath);
  const liveManifests = readManifests(liveDir);
  const manifests = [...liveManifests, ...readManifests(draftsDir)];
  const expected = buildDeployment(manifests, new Set(liveManifests.map((m) => m.id)));
  const problems = [];

  const compareMap = (label, want, got) => {
    for (const [key, value] of Object.entries(want)) {
      if (got[key] === undefined) problems.push(`${label}: ${key} is missing from the configuration`);
      else if (got[key] !== value) problems.push(`${label}: ${key} is ${got[key]} in the configuration, expected ${value}`);
    }
    for (const key of Object.keys(got)) {
      if (want[key] === undefined) problems.push(`${label}: ${key} is in the configuration and no manifest asks for it`);
    }
  };
  compareMap('ports', expected.ports, actual.ports ?? {});

  const comparePairs = (label, wantText, gotText, separator = '=') => {
    const parse = (text) => {
      const map = new Map();
      for (const pair of (text ?? '').split(',').map((p) => p.trim()).filter(Boolean)) {
        const [id, target] = pair.split(separator).map((part) => part.trim());
        if (!id || !target) { problems.push(`${label}: "${pair}" is not id${separator}target`); continue; }
        if (map.has(id)) problems.push(`${label}: ${id} appears twice`);
        map.set(id, target);
      }
      return map;
    };
    const want = parse(wantText);
    const got = parse(gotText);
    for (const [id, target] of want) {
      if (!got.has(id)) problems.push(`${label}: ${id} is missing from the configuration`);
      else if (got.get(id) !== target) problems.push(`${label}: ${id} is ${got.get(id)} in the configuration, expected ${target}`);
    }
    for (const id of got.keys()) {
      if (!want.has(id)) problems.push(`${label}: ${id} is in the configuration and no manifest asks for it`);
    }
  };
  comparePairs('DEVICE_PROBE_HOSTS', expected.deviceProbeHosts, actual.deviceProbeHosts);

  const comparePorts = (label, wantText, gotText) => {
    const parse = (text) => {
      const list = (text ?? '').split(',').map((p) => p.trim()).filter(Boolean);
      const duplicates = list.filter((p, i) => list.indexOf(p) !== i);
      for (const port of duplicates) problems.push(`${label}: ${port} appears twice`);
      return new Set(list);
    };
    const want = parse(wantText);
    const got = parse(gotText);
    for (const port of want) if (!got.has(port)) problems.push(`${label}: ${port} is missing from the configuration`);
    for (const port of got) if (!want.has(port)) problems.push(`${label}: ${port} is in the configuration and no public manifest asks for it`);
  };
  comparePorts('DEVICE_PUBLISHED_PORTS', expected.devicePublishedPorts, actual.devicePublishedPorts);
  comparePairs('TRACCAR_ENABLED_PROTOCOLS', expected.traccarEnabledProtocols, actual.traccarEnabledProtocols, ':');
  if (actual.traccarEnabledProtocolsForLab !== undefined) {
    comparePairs('TRACCAR_ENABLED_PROTOCOLS (lab)', expected.traccarEnabledProtocolsForLab, actual.traccarEnabledProtocolsForLab, ':');
  }

  for (const problem of problems) console.error(`drift: ${problem}`);
  const live = readManifests(liveDir);
  console.log(`${manifests.length} manifest(s) (${manifests.filter((m) => !live.some((l) => l.id === m.id)).length} draft), ${problems.length} problem(s)`);
  process.exit(problems.length > 0 ? 1 : 0);
}

// --- a batch ---------------------------------------------------------------------------------------
const batchPath = value('--batch');
if (!batchPath) {
  console.error('usage: generate-manifests.mjs --batch <file> [--check] [--out <dir>] | --verify [--config <file>]');
  process.exit(2);
}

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
// A protocol decoded by our own ingest has no Traccar row to enable, and naming one in Traccar's list
// would be a request Traccar cannot honour.
const direct = PROTOCOLS.filter((entry) => entry.decoder === 'awcit-ingest' && ids.includes(entry.id)).map((entry) => entry.id);
if (direct.length > 0) {
  console.error(`decoded by our ingest, so they cannot go in Traccar's list: ${direct.join(', ')}`);
  process.exit(2);
}

// Ports already spoken for: every enabled protocol in the registry, and every draft already written -
// a draft whose port was edited by hand is still a claim, and a new batch must not take it.
const existing = [...readManifests(liveDir), ...readManifests(outDir)];
const taken = [
  ...PROTOCOLS.filter((entry) => entry.enabled).map((entry) => ({ protocol: entry.id, port: entry.listener.port })),
  ...existing.map((manifest) => ({ protocol: manifest.id, port: manifest.listenerPort })),
];
const { ports, conflicts } = allocatePorts(
  ids.map((id) => ({ id, preferred: catalog.get(id).port })),
  { taken, reserved: DEFAULT_RESERVED_PORTS, band: DEFAULT_BAND },
);

const drafts = ids.map((id) => {
  const entry = catalog.get(id);
  return {
    id,
    name: '',
    manufacturer: '',
    decoder: 'traccar',
    route: 'gateway',
    listenerPort: ports[id] ?? entry.port,
    public: false,
    lifecycle: 'catalogued',
    _todo: [
      'name: the display name a person recognises',
      'manufacturer: not in the Traccar source',
      'models: the models we intend to support',
      'identifierType: the catalog says nothing about how a device names itself, so this has to be decided and proven against a decoded record',
    ],
    _catalog: {
      port: entry.port,
      transports: Object.entries(entry.transport).filter(([, on]) => on).map(([name]) => name),
      commands: entry.commands.data,
    },
  };
});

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
// Whatever is on disk from an earlier run is about to stop being the current result. It is renamed, not
// deleted, so a failed batch leaves the previous picture readable as what it is - and nothing reads the
// old name as this run's output.
const configPath = path.join(outDir, 'deployment.generated.json');
if (existsSync(configPath)) {
  renameSync(configPath, path.join(outDir, 'deployment.generated.previous.json'));
  writeFileSync(configPath, JSON.stringify({ superseded: true, reason: 'a later batch run started; the previous result is deployment.generated.previous.json' }, null, 2) + '\n');
  console.log('the previous configuration was moved to deployment.generated.previous.json');
}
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

if (conflicts.length > 0) {
  // A partial configuration is worse than none: it would look like the deployment's full picture while
  // silently missing the protocols in conflict. The drafts that are sound are written; the config waits.
  console.error('no deployment configuration written: resolve the conflicts first');
  process.exit(1);
}

const liveManifests = readManifests(liveDir);
const deployment = buildDeployment([...liveManifests, ...readManifests(outDir), ...drafts], new Set(liveManifests.map((m) => m.id)));
writeFileSync(path.join(outDir, 'deployment.generated.json'), JSON.stringify(deployment, null, 2) + '\n');
console.log('deployment configuration for the whole repository:');
console.log(`  DEVICE_PROBE_HOSTS=${deployment.deviceProbeHosts}`);
console.log(`  DEVICE_PUBLISHED_PORTS=${deployment.devicePublishedPorts}`);
console.log(`  TRACCAR_ENABLED_PROTOCOLS=${deployment.traccarEnabledProtocols}`);
console.log(`  (lab) TRACCAR_ENABLED_PROTOCOLS=${deployment.traccarEnabledProtocolsForLab}`);

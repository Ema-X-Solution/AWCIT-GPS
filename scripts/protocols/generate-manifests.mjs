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
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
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

const readManifests = (dir) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.json') && f !== 'deployment.generated.json')
        .sort()
        .map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')))
    : [];

/** Which address the API measures for a protocol: ours lives on ingest, Traccar's on traccar. */
const probeHostFor = (manifest) => (manifest.decoder === 'awcit-ingest' ? 'ingest' : 'traccar');

/**
 * The deployment configuration for everything this repository knows about, in the shape the deployment
 * reads it. Live manifests first, then drafts, then the batch under construction.
 */
function buildDeployment(manifests) {
  const byId = new Map();
  for (const manifest of manifests) if (!byId.has(manifest.id)) byId.set(manifest.id, manifest);
  const all = [...byId.values()].sort((a, b) => a.listenerPort - b.listenerPort);

  const published = all.filter((m) => m.public === true);
  // Traccar is told about the protocols this deployment actually serves through the gateway and has
  // moved past `catalogued`. A catalogued draft is not enabled on production; the lab list below is
  // what the lab starts with.
  const served = all.filter((m) => m.decoder === 'traccar' && m.lifecycle !== 'catalogued');
  const labServed = all.filter((m) => m.decoder === 'traccar');

  return {
    ports: Object.fromEntries(all.map((m) => [m.id, m.listenerPort])),
    deviceProbeHosts: all.map((m) => `${m.id}=${probeHostFor(m)}`).join(','),
    devicePublishedPorts: published.map((m) => String(m.listenerPort)).join(','),
    traccarEnabledProtocols: served.map((m) => `${m.id}:${m.listenerPort}`).join(','),
    traccarEnabledProtocolsForLab: labServed.map((m) => `${m.id}:${m.listenerPort}`).join(','),
  };
}

// --- --verify: the four values against the manifests and the compose files ------------------------
if (verify) {
  const configPath = path.resolve(repoRoot, value('--config') ?? path.join(outDir, 'deployment.generated.json'));
  if (!existsSync(configPath)) {
    console.error(`no deployment configuration at ${path.relative(repoRoot, configPath)}`);
    process.exit(2);
  }
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  // The configuration covers the live directory and the drafts waiting to move into it, which is what
  // the generator builds it from. Comparing against the live directory alone would report every pending
  // draft as drift.
  const manifests = [...readManifests(liveDir), ...readManifests(outDir)];
  const problems = [];

  const ports = new Map();
  for (const manifest of manifests) {
    const other = ports.get(manifest.listenerPort);
    if (other) problems.push(`port ${manifest.listenerPort} is claimed by both ${other} and ${manifest.id}`);
    ports.set(manifest.listenerPort, manifest.id);

    if (config.ports?.[manifest.id] !== manifest.listenerPort) {
      problems.push(`${manifest.id}: the configuration says port ${config.ports?.[manifest.id]}, the manifest says ${manifest.listenerPort}`);
    }
    const expectedHost = probeHostFor(manifest);
    const probe = (config.deviceProbeHosts ?? '').split(',').find((pair) => pair.startsWith(`${manifest.id}=`));
    if (!probe) problems.push(`${manifest.id}: no DEVICE_PROBE_HOSTS entry, so activation would be refused as unconfigured`);
    else if (probe !== `${manifest.id}=${expectedHost}`) {
      problems.push(`${manifest.id}: the configuration probes ${probe}, but its decoder is ${manifest.decoder}, so the address is ${expectedHost}`);
    }

    const publishedPorts = new Set((config.devicePublishedPorts ?? '').split(',').map((p) => p.trim()).filter(Boolean));
    if (manifest.public === true && !publishedPorts.has(String(manifest.listenerPort))) {
      problems.push(`${manifest.id}: public, but ${manifest.listenerPort} is not in DEVICE_PUBLISHED_PORTS, so activation would be refused`);
    }
    if (manifest.public !== true && publishedPorts.has(String(manifest.listenerPort))) {
      problems.push(`${manifest.id}: not public, but ${manifest.listenerPort} is in DEVICE_PUBLISHED_PORTS`);
    }

    const enabled = new Set((config.traccarEnabledProtocols ?? '').split(',').map((p) => p.trim()).filter(Boolean));
    const wantsTraccar = manifest.decoder === 'traccar' && manifest.lifecycle !== 'catalogued' && manifest.public === true;
    if (wantsTraccar && !enabled.has(`${manifest.id}:${manifest.listenerPort}`)) {
      problems.push(`${manifest.id}: served by Traccar on ${manifest.listenerPort}, but TRACCAR_ENABLED_PROTOCOLS does not name it`);
    }
    if (manifest.decoder !== 'traccar' && enabled.has(`${manifest.id}:${manifest.listenerPort}`)) {
      problems.push(`${manifest.id}: decoded by ${manifest.decoder}, and it must not be in Traccar's list`);
    }
  }
  for (const id of Object.keys(config.ports ?? {})) {
    if (!manifests.some((m) => m.id === id)) problems.push(`${id}: the configuration names a protocol with no manifest`);
  }
  for (const problem of problems) console.error(`drift: ${problem}`);
  console.log(`${manifests.length} live manifest(s), ${problems.length} problem(s)`);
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

const taken = PROTOCOLS.filter((entry) => entry.enabled).map((entry) => ({ protocol: entry.id, port: entry.listener.port }));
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

const deployment = buildDeployment([...readManifests(liveDir), ...readManifests(outDir), ...drafts]);
writeFileSync(path.join(outDir, 'deployment.generated.json'), JSON.stringify(deployment, null, 2) + '\n');
console.log('deployment configuration for the whole repository:');
console.log(`  DEVICE_PROBE_HOSTS=${deployment.deviceProbeHosts}`);
console.log(`  DEVICE_PUBLISHED_PORTS=${deployment.devicePublishedPorts}`);
console.log(`  TRACCAR_ENABLED_PROTOCOLS=${deployment.traccarEnabledProtocols}`);
console.log(`  (lab) TRACCAR_ENABLED_PROTOCOLS=${deployment.traccarEnabledProtocolsForLab}`);

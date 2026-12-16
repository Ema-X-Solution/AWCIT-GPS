// Build the protocol catalog from a Traccar source tree, and check that what we ship still matches it.
//
// The catalog is a fact about Traccar, not an opinion about it: which protocols exist in a version,
// which port each one opens, whether it listens on TCP or UDP or an HTTP endpoint, and which command
// types it accepts. Writing that by hand is how a table goes stale without anyone noticing, so it is
// parsed from the pinned tag's own source and nothing else.
//
//   node scripts/db/import-traccar-catalog.mjs --source <traccar-src> --version 6.18.1 \
//        --out docs/protocols/traccar-6.18.1-protocols.tsv \
//        --emit-ts packages/protocols/src/catalog.generated.ts
//   node scripts/db/import-traccar-catalog.mjs --source <traccar-src> --check   # no writes; exit 2 on drift
//
// Where each fact comes from, in the pinned tree:
//   protocol names and default ports  org/traccar/config/ProtocolConfig.java
//   TCP / UDP / outbound connectors   the TrackerServer and TrackerClient constructors in <Name>Protocol.java
//   HTTP endpoints                    an HTTP or WebSocket decoder in the same file
//   accepted command types            setSupportedDataCommands / setSupportedTextCommands in the same file
//   command type strings              org/traccar/model/Command.java
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const has = (name) => args.includes(`--${name}`);

const source = arg('source');
if (!source) {
  console.error('--source <path to a traccar checkout> is required');
  process.exit(2);
}
const check = has('check');
const outPath = arg('out', 'docs/protocols/traccar-6.18.1-protocols.tsv');
const tsPath = arg('emit-ts', 'packages/protocols/src/catalog.generated.ts');

const javaDir = path.join(source, 'src/main/java/org/traccar');
const protocolDir = path.join(javaDir, 'protocol');
for (const dir of [javaDir, protocolDir]) {
  if (!existsSync(dir)) {
    console.error(`not a Traccar source tree: ${dir} is missing`);
    process.exit(2);
  }
}

/** The version the tree claims to be, so the file can never be regenerated from another tag by accident. */
function versionOfTree() {
  const explicit = arg('version');
  const build = path.join(source, 'build.gradle');
  let fromTree;
  if (existsSync(build)) {
    const m = readFileSync(build, 'utf8').match(/^\s*version\s*=\s*'([^']+)'/m);
    if (m) fromTree = m[1];
  }
  // The tree is the authority, and it is the only authority. `--version` may confirm it and nothing
  // else: a catalog regenerated from one tag and labelled with another is a fact about the wrong
  // release, and every row it ships inherits the mistake. A tree whose version cannot be read is not
  // a tree whose version may be supplied by hand - that is the same mistake with the label chosen by
  // whoever ran the command - so the flag cannot stand in for a missing build.gradle either.
  if (!fromTree) {
    console.error(
      `could not read the version from ${path.join(source, 'build.gradle')}; the tree has to declare it, --version cannot supply it`,
    );
    process.exit(2);
  }
  if (explicit && explicit !== fromTree) {
    console.error(`--version ${explicit} does not match the source tree, which is ${fromTree}`);
    process.exit(2);
  }
  return fromTree;
}

/** Traccar's command constants, so the catalog names a type the way its API does ("engineStop"). */
function commandTypeStrings() {
  const file = path.join(javaDir, 'model/Command.java');
  const text = readFileSync(file, 'utf8');
  const map = new Map();
  for (const m of text.matchAll(/String\s+(TYPE_[A-Z0-9_]+)\s*=\s*"([^"]+)"/g)) map.set(m[1], m[2]);
  if (map.size === 0) {
    console.error('no command types found in Command.java: the file changed shape');
    process.exit(2);
  }
  return map;
}

const commandStrings = commandTypeStrings();

function commandList(source, method) {
  const m = source.match(new RegExp(`${method}\\(([\\s\\S]*?)\\);`));
  if (!m) return [];
  const types = [...m[1].matchAll(/Command\.(TYPE_[A-Z0-9_]+)/g)].map((x) => commandStrings.get(x[1]) ?? x[1]);
  return [...new Set(types)];
}

function protocolTable() {
  const text = readFileSync(path.join(javaDir, 'config/ProtocolConfig.java'), 'utf8');
  const rows = [...text.matchAll(/put\((\w+)\.class,\s*(\d+)\)/g)].map((m) => ({
    className: m[1],
    id: m[1].slice(0, -'Protocol'.length).toLowerCase(),
    port: Number(m[2]),
  }));
  if (rows.length === 0) {
    console.error('no protocols found in ProtocolConfig.java: the file changed shape');
    process.exit(2);
  }
  return rows;
}

function facts(className) {
  const file = path.join(protocolDir, `${className}.java`);
  if (!existsSync(file)) {
    console.error(`protocol class file is missing: ${file}`);
    process.exit(2);
  }
  const text = readFileSync(file, 'utf8');
  return {
    tcp: /addServer\(new TrackerServer\(config,\s*getName\(\),\s*false\)/.test(text),
    udp: /addServer\(new TrackerServer\(config,\s*getName\(\),\s*true\)/.test(text),
    http: /HttpRequestDecoder|HttpServerCodec|WebSocketServerProtocolHandler/.test(text),
    outbound: /addClient\(/.test(text),
    data: commandList(text, 'setSupportedDataCommands'),
    text: commandList(text, 'setSupportedTextCommands'),
  };
}

const version = versionOfTree();
const entries = protocolTable()
  .map((p) => ({ ...p, ...facts(p.className) }))
  .sort((a, b) => a.port - b.port || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

const yes = (v) => (v ? 'yes' : 'no');
const tsv = [
  'protocol\tdefault_port\ttcp_server\tudp_server\thttp\toutbound_client\tdata_commands\ttext_commands',
  ...entries.map((e) => [e.id, e.port, yes(e.tcp), yes(e.udp), yes(e.http), yes(e.outbound), e.data.join(' '), e.text.join(' ')].join('\t')),
].join('\n') + '\n';

const summary = {
  traccarVersion: version,
  protocols: entries.length,
  withPort: entries.filter((e) => e.port > 0).length,
  tcp: entries.filter((e) => e.tcp).length,
  udp: entries.filter((e) => e.udp).length,
  udpOnly: entries.filter((e) => e.udp && !e.tcp).length,
  http: entries.filter((e) => e.http).length,
  outbound: entries.filter((e) => e.outbound).length,
  withDataCommands: entries.filter((e) => e.data.length > 0).length,
  withTextCommands: entries.filter((e) => e.text.length > 0).length,
  withAnyCommand: entries.filter((e) => e.data.length || e.text.length).length,
};

function tsModule() {
  const lines = [];
  lines.push('// GENERATED FILE. Do not edit by hand.');
  lines.push('//');
  lines.push(`// Every protocol Traccar ${version} can decode, with the port it opens and the command types it accepts.`);
  lines.push('// Regenerate with:');
  lines.push('//   node scripts/db/import-traccar-catalog.mjs --source <traccar-src> --emit-ts packages/protocols/src/catalog.generated.ts');
  lines.push('// and prove it still matches with --check. The facts come from the pinned tag\'s own source, never');
  lines.push('// from documentation: see the header of that script for which file each column comes from.');
  lines.push('');
  lines.push('/** One protocol as Traccar describes it. Nothing here says we support it; see the registry. */');
  lines.push('export interface TraccarCatalogEntry {');
  lines.push('  /** Traccar\'s own protocol id, which is also the key our registry uses. */');
  lines.push('  id: string;');
  lines.push('  /** The port Traccar opens for it on a fresh install. 0 means it does not listen at all. */');
  lines.push('  port: number;');
  lines.push('  transport: { tcp: boolean; udp: boolean; http: boolean; outbound: boolean };');
  lines.push('  /** Command types the protocol accepts, named the way Traccar\'s API names them. */');
  lines.push('  commands: { data: readonly string[]; text: readonly string[] };');
  lines.push('}');
  lines.push('');
  lines.push(`export const TRACCAR_CATALOG_VERSION = '${version}';`);
  lines.push('');
  lines.push('export const TRACCAR_CATALOG: readonly TraccarCatalogEntry[] = [');
  for (const e of entries) {
    const data = e.data.length ? `[${e.data.map((c) => `'${c}'`).join(', ')}]` : '[]';
    const text = e.text.length ? `[${e.text.map((c) => `'${c}'`).join(', ')}]` : '[]';
    lines.push(
      `  { id: '${e.id}', port: ${e.port}, transport: { tcp: ${e.tcp}, udp: ${e.udp}, http: ${e.http}, outbound: ${e.outbound} }, commands: { data: ${data}, text: ${text} } },`,
    );
  }
  lines.push('];');
  lines.push('');
  return lines.join('\n');
}

if (check) {
  const current = existsSync(outPath) ? readFileSync(outPath, 'utf8') : '';
  const currentTs = existsSync(tsPath) ? readFileSync(tsPath, 'utf8') : '';
  const problems = [];
  if (current !== tsv) problems.push(`${outPath} does not match ${version}`);
  if (currentTs !== tsModule()) problems.push(`${tsPath} does not match ${version}`);
  if (problems.length > 0) {
    console.error('the shipped catalog is not what this Traccar tree describes:');
    for (const p of problems) console.error('  - ' + p);
    process.exit(2);
  }
  console.log(JSON.stringify({ checked: true, ...summary }, null, 2));
  process.exit(0);
}

writeFileSync(outPath, tsv);
writeFileSync(tsPath, tsModule());
console.log(JSON.stringify({ written: [outPath, tsPath], ...summary }, null, 2));

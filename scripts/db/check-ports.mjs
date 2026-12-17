// Compare the port inventory against the compose files that actually publish the ports.
//
// The inventory in `packages/protocols` is a registry: it says which port each enabled protocol
// listens on, who decodes it, and which transports we accept. Two files in this repository publish
// ports, and they belong to different owners:
//
//   docker-compose.yml                        our own services   (5027, our ingest)
//   deploy/traccar/docker-compose.traccar.yml  Traccar's gateway  (5023, GT06)
//
// For each of them this checks the whole mapping, not only the host port: the container port has to
// be the port the protocol listens on (a `5027:9999` mapping publishes something no device reaches),
// the transport has to be one we accept, and neither file may publish a port that belongs to the
// other. It reads files. It does not read the server's live configuration, and it says so rather than
// implying that a file in the repository is what is running.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Where each compose file sits, and whose ports it is allowed to publish. */
export const PORT_SOURCES = [
  { file: 'docker-compose.yml', owner: 'awcit-ingest' },
  { file: 'deploy/traccar/docker-compose.traccar.yml', owner: 'traccar' },
];

function cleanEntry(raw) {
  return raw
    .replace(/\s+#.*$/, '') // a trailing comment after a mapping
    .trim()
    .replace(/^["']|["']$/g, '');
}

/** One `host:container[/transport]` mapping. Throws on anything else: a form this cannot read is a
 *  port nobody checked, which is worse than a check that fails. */
export function parseMapping(raw) {
  const text = cleanEntry(raw);
  const slash = text.split('/');
  if (slash.length > 2) throw new Error(`unparsed port mapping "${text}"`);
  const transport = slash.length === 2 ? slash[1].trim().toLowerCase() : 'unspecified';
  if (transport !== 'unspecified' && transport !== 'tcp' && transport !== 'udp') {
    throw new Error(`unparsed transport in "${text}"`);
  }
  const parts = slash[0].split(':');
  if (parts.length !== 2) throw new Error(`unparsed port mapping "${text}": expected "host:container"`);
  const host = Number(parts[0]);
  const container = Number(parts[1]);
  if (!Number.isInteger(host) || !Number.isInteger(container)) throw new Error(`unparsed port mapping "${text}"`);
  return { host, container, transport };
}

/**
 * Every published port in a compose file, in both forms this repository uses: the inline list
 * (`ports: ["5027:5027"]`) and the block list (`ports:` followed by `- "5023:5023/tcp"` lines).
 */
export function publishedPorts(composeText) {
  const lines = composeText.split('\n');
  const entries = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^(\s*)ports:\s*(.*)$/.exec(lines[i]);
    if (!match) continue;
    const indent = match[1].length;
    const rest = match[2].trim();
    if (rest.startsWith('[')) {
      const inner = rest.replace(/^\[/, '').replace(/\]\s*(#.*)?$/, '');
      for (const item of inner.split(',')) {
        if (item.trim()) entries.push(parseMapping(item));
      }
      continue;
    }
    // Block form: `- item` lines indented deeper than the key, until the indentation returns.
    for (let j = i + 1; j < lines.length; j += 1) {
      const line = lines[j];
      if (!line.trim() || /^\s*#/.test(line)) continue;
      const item = /^(\s*)-\s+(.*)$/.exec(line);
      if (!item || item[1].length <= indent) break;
      const value = cleanEntry(item[2]);
      if (value) entries.push(parseMapping(value));
    }
  }
  return entries;
}

/**
 * The problems, as sentences. Empty means the inventory and the files agree.
 *
 * `sources` is `[{ file, owner, text }]`: the owner is the side allowed to publish ports in that file,
 * which is what makes a Traccar port appearing in our compose a finding rather than a coincidence.
 */
export function comparePorts(inventory, sources) {
  const problems = [];
  const seen = new Set();
  for (const source of sources) {
    const entries = publishedPorts(source.text);
    for (const entry of entries) {
      const row = inventory.find((p) => p.port === entry.host || p.port === entry.container);
      const where = `${source.file}: ${entry.host}:${entry.container}${entry.transport === 'unspecified' ? '' : `/${entry.transport}`}`;
      if (!row) {
        problems.push(`${where} publishes a port no enabled protocol owns`);
        continue;
      }
      seen.add(row.protocol);
      if (row.public !== true) {
        // The other direction of the same rule: a protocol this deployment does not publish must not
        // appear in a compose file at all. Publishing one by accident opens a port for a family nobody
        // approved, and the manifest's `public: false` is the record of that decision.
        problems.push(`${where} publishes ${row.protocol}, which this deployment does not declare public`);
        continue;
      }
      if (row.owner !== source.owner) {
        problems.push(`${where} publishes ${row.protocol}'s port, which belongs to ${row.owner}, not to this file`);
      }
      if (entry.host !== entry.container) {
        // A published port here is a device's port: it has to arrive on the same number inside.
        problems.push(`${where} maps host ${entry.host} to container ${entry.container}; ${row.protocol} listens on ${row.port}`);
      }
      if (entry.container !== row.port) {
        problems.push(`${where} sends traffic to container port ${entry.container}, but ${row.protocol} listens on ${row.port}`);
      }
      if (entry.transport === 'udp' && !row.awcitTransports.includes('udp')) {
        problems.push(`${where} publishes udp, but ${row.protocol} accepts ${row.awcitTransports.join('/')} here`);
      }
    }
  }
  for (const source of sources) {
    // Only a protocol this deployment publishes to devices has to appear in a compose file. A protocol
    // that is not public - one proven in the lab, or one reachable only inside the network - is not
    // published by these files, and demanding a production port for it would make the lab's proof
    // require a production change. What is actually open is `DEVICE_PUBLISHED_PORTS`, and readiness
    // refuses activation for a port that is not in it.
    for (const row of inventory.filter((p) => p.owner === source.owner && p.public === true)) {
      if (!seen.has(row.protocol)) {
        problems.push(`${row.protocol} is enabled on ${row.port} but ${source.file} publishes no such port`);
      }
    }
  }
  return problems;
}

function main() {
  const require = createRequire(path.join(repoRoot, 'package.json'));
  const { portInventory } = require('@awcit/protocols');
  const inventory = portInventory();
  const sources = PORT_SOURCES.map((s) => ({
    ...s,
    text: readFileSync(path.join(repoRoot, s.file), 'utf8'),
  }));
  for (const p of inventory) {
    console.log(
      `${p.protocol}\t${p.port}\t${p.owner}\tpublic=${p.public}\t` +
        `catalog=[${p.catalogTransports.join(',')}]\tawcit=[${p.awcitTransports.join(',')}]`,
    );
  }
  const problems = comparePorts(inventory, sources);
  for (const s of sources) {
    for (const e of publishedPorts(s.text)) {
      console.log(`${s.file}\t${e.host}:${e.container}\t${e.transport}`);
    }
  }
  console.log(`[scope] repo files only: ${sources.map((s) => s.file).join(', ')}; the server's live configuration is not read`);
  if (problems.length) {
    for (const problem of problems) console.error(`[x] ${problem}`);
    process.exit(1);
  }
  console.log(`[ok] ${inventory.length} enabled ports agree with the compose files that publish them`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) main();

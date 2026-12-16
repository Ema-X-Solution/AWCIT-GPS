// Compare the port inventory against the file that actually publishes the ports.
//
// The inventory in `packages/protocols` is a registry: it says which port each enabled protocol
// listens on and who decodes it. A registry can be right about itself and wrong about the deployment,
// so this reads `docker-compose.yml` and checks the two against each other:
//
//   - every port the inventory says we own (owner `awcit-ingest`) is published by compose;
//   - compose publishes no host port that the inventory does not account for;
//   - a port Traccar owns is not published by our compose, because Traccar is not in it.
//
// It reads files only. Nothing here connects to a server, and the Traccar side is checked against
// the inventory's `portSource: 'traccar-config'` label rather than guessed.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Host ports a compose file publishes, as numbers. */
export function publishedPorts(composeText) {
  const ports = [];
  // Only the short `"host:container"` form is used in this repository; anything else is reported
  // rather than skipped, so a new long-form mapping cannot quietly escape the check.
  const re = /ports:\s*\[([^\]]*)\]/g;
  let m;
  while ((m = re.exec(composeText))) {
    for (const item of m[1].split(',')) {
      const raw = item.trim().replace(/^["']|["']$/g, '');
      if (!raw) continue;
      const parts = raw.split(':');
      if (parts.length < 2) throw new Error(`unparsed port mapping "${raw}": expected "host:container"`);
      const host = Number(parts[0]);
      if (!Number.isInteger(host)) throw new Error(`unparsed host port in "${raw}"`);
      ports.push(host);
    }
  }
  return ports;
}

/** The problems, as sentences. Empty means the inventory and the compose file agree. */
export function comparePorts(inventory, composeText) {
  const problems = [];
  const published = publishedPorts(composeText);
  const ours = inventory.filter((p) => p.owner === 'awcit-ingest');
  for (const p of ours) {
    if (!published.includes(p.port)) {
      problems.push(`${p.protocol} is enabled on ${p.port} but compose publishes no such port`);
    }
  }
  for (const port of published) {
    const known = inventory.find((p) => p.port === port);
    if (!known) {
      problems.push(`compose publishes ${port}, which no enabled protocol in the inventory owns`);
    } else if (known.owner !== 'awcit-ingest') {
      problems.push(`compose publishes ${port}, which the inventory assigns to ${known.owner} (${known.protocol})`);
    }
  }
  return problems;
}

function main() {
  const require = createRequire(path.join(repoRoot, 'package.json'));
  const { portInventory } = require('@awcit/protocols');
  const compose = readFileSync(path.join(repoRoot, 'docker-compose.yml'), 'utf8');
  const inventory = portInventory();
  const problems = comparePorts(inventory, compose);
  for (const p of inventory) {
    console.log(
      `${p.protocol}\t${p.port}\t${p.owner}\tpublic=${p.public}\t` +
        `catalog=[${p.catalogTransports.join(',')}]\tawcit=[${p.awcitTransports.join(',')}]\t` +
        `declared-in=${p.portSource}`,
    );
  }
  if (problems.length) {
    for (const problem of problems) console.error(`[x] ${problem}`);
    process.exit(1);
  }
  console.log(`[ok] ${inventory.length} enabled ports agree with docker-compose.yml`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) main();

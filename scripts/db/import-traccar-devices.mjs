// The official device list, parsed into a table the registry can be checked against.
//
// Traccar's protocol source says what a protocol is; it says nothing about which model speaks it. The
// project publishes that mapping as a table on https://www.traccar.org/devices/ — one row per device:
// name, protocol, port. This script turns that page into a checked-in TSV, and reports what it cannot
// resolve instead of guessing.
//
//   node scripts/db/import-traccar-devices.mjs --source devices.html --out docs/protocols/traccar-devices.tsv
//   node scripts/db/import-traccar-devices.mjs --source devices.html --check
//
// The page is fetched by a person, not by this script: a build that depends on a website being up is a
// build that fails for the wrong reason. `--check` compares the checked-in TSV with a fresh parse.
//
// Three things the page does not give, and this script therefore does not invent:
//   - a manufacturer column. The company is not in the table; deriving it from the device name is a
//     guess, and a guess here becomes a wrong protocol suggestion in the activation screen.
//   - a protocol for every row. 24 rows carry "-" and name a group instead ("clones", "relay").
//   - one row per model. The same name appears more than once on the page; those are reported.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};

const decode = (s) =>
  s
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

const stripTags = (s) => decode(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

/** Every `<tr>` with three cells: device, protocol, port. */
export function parseDeviceTable(html) {
  const rows = [];
  for (const row of html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) ?? []) {
    const cells = (row.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/g) ?? []).map(stripTags);
    if (cells.length < 3) continue;
    const [device, protocol, port] = cells;
    if (!device || /^device$/i.test(device)) continue; // the header row
    if (/^-+$/.test(device)) continue; // a separator row
    rows.push({ device, protocol, port });
  }
  return rows;
}

/**
 * What the table holds, in the terms a reviewer asks about: how many rows, how many distinct names,
 * which names repeat, and which rows name no protocol at all.
 */
export function summarise(rows) {
  const byName = new Map();
  for (const r of rows) byName.set(r.device, (byName.get(r.device) ?? 0) + 1);
  const duplicates = [...byName.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const noProtocol = rows.filter((r) => r.protocol === '-');
  const protocols = new Set(rows.map((r) => r.protocol).filter((p) => p !== '-'));
  return {
    rows: rows.length,
    distinctNames: byName.size,
    duplicateNames: duplicates.length,
    duplicateRows: duplicates.reduce((n, [, c]) => n + c - 1, 0),
    protocols: protocols.size,
    noProtocolRows: noProtocol.length,
    noProtocolGroups: [...new Set(noProtocol.map((r) => r.port))].sort(),
    topDuplicates: duplicates.slice(0, 10).map(([name, count]) => ({ name, count })),
  };
}

const TSV_HEADER = 'device\tprotocol\tport';

export function toTsv(rows) {
  const sorted = [...rows].sort((a, b) => a.device.localeCompare(b.device) || a.protocol.localeCompare(b.protocol));
  return [TSV_HEADER, ...sorted.map((r) => [r.device, r.protocol, r.port].join('\t'))].join('\n') + '\n';
}

function main() {
  const source = arg('source');
  const out = arg('out');
  const check = process.argv.includes('--check');
  if (!source) {
    console.error('--source <file.html> is required (fetch the page yourself: curl -sL https://www.traccar.org/devices/ > devices.html)');
    process.exit(2);
  }
  const html = readFileSync(source, 'utf8');
  const rows = parseDeviceTable(html);
  if (rows.length === 0) {
    // A parse that finds nothing is a parse that understood nothing: it must not write an empty table
    // that later looks like "the page has no devices".
    console.error('no device rows found in the source; the page shape changed and the parser did not follow it');
    process.exit(2);
  }
  const summary = summarise(rows);
  const tsv = toTsv(rows);
  if (check) {
    if (!out) {
      console.error('--check needs --out <checked-in file>');
      process.exit(2);
    }
    const current = readFileSync(path.resolve(out), 'utf8');
    if (current !== tsv) {
      console.error(`${out} does not match the source page; regenerate it`);
      process.exit(1);
    }
    console.log(JSON.stringify({ ...summary, checked: out, drift: 0 }, null, 2));
    return;
  }
  if (!out) {
    console.error('--out <file.tsv> is required (or --check with --out)');
    process.exit(2);
  }
  writeFileSync(out, tsv);
  console.log(JSON.stringify({ ...summary, written: out }, null, 2));
}

// Run only when executed as a script: the tests import the functions above, and an import that runs
// main() would need a --source that the test does not have.
if (process.argv[1] && path.basename(process.argv[1]) === 'import-traccar-devices.mjs') main();

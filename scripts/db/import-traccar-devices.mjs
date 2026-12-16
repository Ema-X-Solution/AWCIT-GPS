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
import { createRequire } from 'node:module';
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

/**
 * The device table itself, found by its own header.
 *
 * The page carries more than one table - a news list, a footer - and the first version of this parser
 * took any `<tr>` with three cells, so a news row could be read as a device named after a date with a
 * protocol called "Link". The table is now the one whose header row says Device, Protocol, Port; no
 * other table on the page is read at all.
 *
 * A row inside that table which does not carry the three cells is not skipped: it is returned in
 * `problems`, because a row silently dropped is a device missing from the catalog that nobody sees.
 */
export function parseDeviceTable(html) {
  const tables = html.match(/<table[^>]*>[\s\S]*?<\/table>/g) ?? [];
  const wanted = ['device', 'protocol', 'port'];
  let table = null;
  for (const candidate of tables) {
    for (const row of candidate.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) ?? []) {
      const cells = (row.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/g) ?? []).map((c) => stripTags(c).toLowerCase());
      if (cells.length === 3 && wanted.every((w) => cells.includes(w))) { table = candidate; break; }
    }
    if (table) break;
  }
  if (!table) throw new Error('no Device/Protocol/Port table on the page: the layout changed, read it before trusting a parse');

  const rows = [];
  const problems = [];
  for (const row of table.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) ?? []) {
    const cells = (row.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/g) ?? []).map(stripTags);
    if (cells.length === 3 && wanted.every((w, i) => cells[i].toLowerCase() === w)) continue; // the header
    if (cells.every((c) => c === '' || /^-+$/.test(c))) continue; // a spacer or separator row
    if (cells.length !== 3) {
      problems.push({ reason: 'incomplete-row', cells, snippet: row.slice(0, 160) });
      continue;
    }
    const [device, protocol, port] = cells;
    if (!device) {
      problems.push({ reason: 'empty-device', cells, snippet: row.slice(0, 160) });
      continue;
    }
    rows.push({ device, protocol, port });
  }
  return { rows, problems };
}

/**
 * The parse, checked against the protocol registry rather than trusted.
 *
 * Two things the page can carry without anyone noticing: a protocol name Traccar does not register,
 * and a port that disagrees with that protocol's own default. Neither row is dropped here - it still
 * names a real device - but both are reported, and a report a person has to read is the point. Rows
 * whose protocol is "-" name a group ("clones", "relay") and are kept for manual classification.
 */
export function validateRows(rows, protocols) {
  const invalid = [];
  for (const row of rows) {
    if (row.protocol === '-') continue; // a group, classified by hand
    const entry = protocols.get(row.protocol);
    if (!entry) {
      invalid.push({ ...row, reason: 'unknown-protocol' });
      continue;
    }
    const port = Number(row.port);
    if (!Number.isInteger(port) || port <= 0) {
      invalid.push({ ...row, reason: 'invalid-port' });
      continue;
    }
    if (entry.port > 0 && entry.port !== port) invalid.push({ ...row, reason: 'port-mismatch', expected: entry.port });
  }
  return invalid;
}

/**
 * What the table holds, in the terms a reviewer asks about: how many rows, how many distinct names,
 * which names repeat, and which rows name no protocol at all.
 */
export function summarise(rows) {
  const byName = new Map();
  for (const r of rows) byName.set(r.device, (byName.get(r.device) ?? 0) + 1);
  const duplicates = [...byName.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  // Names that differ only in case ("Gosafe G1C" and "GoSafe G1C") are two rows for what a person
  // reads as one device, under two different protocols. They are not merged: both relations are real,
  // and merging them would be choosing a protocol. They are reported so the difference is visible.
  const byCase = new Map();
  for (const r of rows) {
    const key = r.device.toLowerCase().replace(/\s+/g, ' ');
    byCase.set(key, [...(byCase.get(key) ?? []), r]);
  }
  const caseOnlyDuplicates = [...byCase.values()]
    .filter((group) => new Set(group.map((r) => r.device)).size > 1)
    .map((group) => group.map((r) => ({ device: r.device, protocol: r.protocol, port: r.port })));
  const noProtocol = rows.filter((r) => r.protocol === '-');
  const protocols = new Set(rows.map((r) => r.protocol).filter((p) => p !== '-'));
  return {
    rows: rows.length,
    distinctNames: byName.size,
    distinctNamesIgnoringCase: byCase.size,
    caseOnlyDuplicateNames: caseOnlyDuplicates.length,
    caseOnlyDuplicates,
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
  let parsed;
  try {
    parsed = parseDeviceTable(html);
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  const { rows, problems } = parsed;
  if (rows.length === 0) {
    // A parse that finds nothing is a parse that understood nothing: it must not write an empty table
    // that later looks like "the page has no devices".
    console.error('no device rows found in the source; the page shape changed and the parser did not follow it');
    process.exit(2);
  }
  // Checked against the registry the application ships, not against a copy of it.
  const { TRACCAR_CATALOG } = createRequire(import.meta.url)('@awcit/protocols');
  const registry = new Map(TRACCAR_CATALOG.map((entry) => [entry.id, entry]));
  const invalid = validateRows(rows, registry);
  const summary = { ...summarise(rows), problems, invalidRows: invalid.length, invalid: invalid.slice(0, 20) };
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

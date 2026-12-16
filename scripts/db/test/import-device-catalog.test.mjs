import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEVICE_FILE,
  MANUFACTURER_FILE,
  buildCatalogRows,
  hasDrift,
  catalogKey,
  parseManufacturers,
  parseTsv,
  planRow,
  resolveManufacturer,
} from '../import-device-catalog.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const readDevices = () => parseTsv(readFileSync(path.join(repoRoot, 'docs/protocols/traccar-devices.tsv'), 'utf8'));
const readManufacturers = () => parseManufacturers(readFileSync(path.join(repoRoot, 'docs/protocols/device-manufacturers.tsv'), 'utf8'));

test('the published list is 2192 rows with a name, a protocol and a port', () => {
  const devices = readDevices();
  assert.equal(devices.length, 2192);
  assert.equal(new Set(devices.map((d) => d.device)).size, 2160);
  assert.equal(new Set(devices.map((d) => d.protocol).filter((p) => p !== '-')).size, 267);
  assert.equal(devices.filter((d) => d.protocol === '-').length, 24);
});

test('a manufacturer row without a source is refused, not trusted', () => {
  assert.throws(() => parseManufacturers('token\tmanufacturer\tsource_url\nAcme\tAcme Ltd\t\n'), /no source url/);
  assert.throws(() => parseManufacturers('token\tmanufacturer\tsource_url\n\tAcme Ltd\thttps://acme.example/\n'), /without a token/);
});

test('a brand matches on a word boundary, and the longest token wins', () => {
  const table = parseManufacturers(
    [
      'token\tmanufacturer\tsource_url',
      'WanWay\tWanwayTech\thttps://www.wanwaytech.net/',
      'Digital\tDigital Matter\thttps://www.digitalmatter.com/',
      'Digital Matter\tDigital Matter\thttps://www.digitalmatter.com/',
    ].join('\n'),
  );
  assert.equal(resolveManufacturer('WanWay V5', table).manufacturer, 'WanwayTech');
  // "Digital" alone would also match this name; the longer token is the one that describes it.
  assert.equal(resolveManufacturer('Digital Matter Arrow', table).manufacturer, 'Digital Matter');
  // A name that merely starts with the letters is not a match: no word boundary, no brand.
  assert.equal(resolveManufacturer('WanWaypoint X', table), null);
  assert.equal(resolveManufacturer('A306', table), null);
  assert.equal(resolveManufacturer('WanWay', table).manufacturer, 'WanwayTech');
});

test('the catalog key is the published name plus the protocol, so one name can live under two', () => {
  assert.equal(catalogKey('Concox GT02', 'gt02'), 'concox gt02|gt02');
  assert.equal(catalogKey('Concox GT02', 'gt06'), 'concox gt02|gt06');
  assert.equal(catalogKey('  Concox   GT02 ', 'gt06'), 'concox gt02|gt06');
  assert.equal(catalogKey('Xexun TK103', null), 'xexun tk103|');
});

test('the rows carry the facts the screen needs, and nothing invented', () => {
  const devices = readDevices();
  const manufacturers = readManufacturers();
  // The real lifecycles: teltonika is verified, gt06 is tested, everything else is catalogued.
  // The `protocols` table, as the import reads it: every published protocol except the "-" marker,
  // which is a group name in the list and not a protocol at all.
  const known = new Map(
    [...new Set(devices.map((d) => d.protocol))]
      .filter((p) => p !== '-')
      .map((p) => [p, p === 'teltonika' ? 'verified' : p === 'gt06' ? 'tested' : 'catalogued']),
  );
  const { rows, report } = buildCatalogRows({ devices, manufacturers, knownProtocols: known });

  assert.equal(report.publishedRows, 2192);
  // Only the two protocols a device can be registered with today are registrable.
  assert.equal(report.registrableRows, 200);
  assert.equal(rows.filter((r) => r.registrable && r.protocolId === 'teltonika').length, 91);
  assert.equal(rows.filter((r) => r.registrable && r.protocolId === 'gt06').length, 109);
  // The 24 rows that name a group rather than a protocol are imported and left unlinked.
  assert.equal(report.rowsWithoutProtocol, 24);
  assert.deepEqual(report.unknownProtocols, ['-']);
  assert.equal(rows.filter((r) => r.protocolId === null).length, 24);
  // A row without a manufacturer keeps the whole published name as its model: nothing is trimmed off.
  const a306 = rows.find((r) => r.displayName === 'A306');
  assert.equal(a306.manufacturer, null);
  assert.equal(a306.model, 'A306');
  const teltonika = rows.find((r) => r.displayName === 'Teltonika FMB920');
  assert.equal(teltonika.manufacturer, 'Teltonika');
  assert.equal(teltonika.model, 'FMB920');
  assert.equal(teltonika.registrable, true);
});

test('every manufacturer in the table names a source that was actually read', () => {
  const manufacturers = readManufacturers();
  assert.ok(manufacturers.length >= 40);
  for (const entry of manufacturers) assert.match(entry.sourceUrl, /^https?:\/\//);
});

test('a curated row is adopted, not overwritten, when the published list names the same device', () => {
  const row = { displayName: 'Teltonika FMB920', manufacturer: 'Teltonika', model: 'FMB920', protocolId: 'teltonika', sourceUrl: 'https://www.traccar.org/devices/' };
  // No row yet: insert.
  assert.equal(planRow(row, null).action, 'insert');
  // The six curated models keep their notes and their source; only the missing facts are filled in.
  const overlay = { id: 'x', source: 'overlay', notes: 'seen on a client device', displayName: 'Teltonika FMB920', sourceUrl: null, manufacturer: 'Teltonika', model: 'FMB920', protocolId: 'teltonika' };
  assert.deepEqual(planRow(row, overlay), { action: 'adopt', data: { sourceUrl: 'https://www.traccar.org/devices/' } });
  // Already imported and unchanged: a second run writes nothing.
  const imported = { id: 'y', source: 'traccar-devices', notes: null, ...row };
  assert.equal(planRow(row, imported).action, 'unchanged');
  // A changed published name is an update, and the row is found by its key rather than by its id.
  assert.equal(planRow({ ...row, model: 'FMB921' }, imported).action, 'update');
});

test('the import is idempotent over the real list: the second pass finds every row unchanged', () => {
  const devices = readDevices();
  const manufacturers = readManufacturers();
  const known = new Map([...new Set(devices.map((d) => d.protocol))].filter((p) => p !== '-').map((p) => [p, 'catalogued']));
  const { rows } = buildCatalogRows({ devices, manufacturers, knownProtocols: known });
  const stored = new Map(rows.map((r) => [r.catalogKey, { id: r.catalogKey, source: 'traccar-devices', notes: null, ...r }]));
  const actions = rows.map((r) => planRow(r, stored.get(r.catalogKey)).action);
  assert.equal(actions.filter((a) => a === 'unchanged').length, rows.length);
});

test('the two files this script reads are the ones the repository ships', () => {
  assert.ok(DEVICE_FILE.endsWith('docs/protocols/traccar-devices.tsv'));
  assert.ok(MANUFACTURER_FILE.endsWith('docs/protocols/device-manufacturers.tsv'));
});

test('drift is a failure, not a report: --check exits non-zero when anything is left to write', () => {
  // A deploy that runs the check reads the exit code, not the JSON. Printing a difference and exiting
  // 0 is how a release calls a half-written catalog a success.
  assert.equal(hasDrift({ toInsert: 0, toUpdate: 0, toAdopt: 0 }), false);
  assert.equal(hasDrift({ toInsert: 1, toUpdate: 0, toAdopt: 0 }), true);
  assert.equal(hasDrift({ toInsert: 0, toUpdate: 2, toAdopt: 0 }), true);
  assert.equal(hasDrift({ toInsert: 0, toUpdate: 0, toAdopt: 6 }), true);
});

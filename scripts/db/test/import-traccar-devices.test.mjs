// The device list parser, on a fixture instead of the live page: a test that needs a website is a test
// that fails for the wrong reason. The fixture keeps the shapes the real page uses - a header row, a
// row with no protocol, a name that appears twice, and the nbsp padding in the recommended row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseDeviceTable, summarise, toTsv, validateRows } from '../import-traccar-devices.mjs';

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../import-traccar-devices.mjs');

const HTML = `<table>
<tr><th>Device</th><th>Protocol</th><th>Port</th></tr>
<tr><td>Freematics ONE+&nbsp;&nbsp;RECOMMENDED</td><td>freematics</td><td>5170</td></tr>
<tr><td>Coban TK103-2B</td><td>gps103</td><td>5001</td></tr>
<tr><td>Concox GT02A</td><td>-</td><td>clones</td></tr>
<tr><td>Concox GT02A</td><td>gt06</td><td>5023</td></tr>
</table>`;

test('reads the three columns and drops the header', () => {
  const { rows } = parseDeviceTable(HTML);
  assert.deepEqual(rows, [
    { device: 'Freematics ONE+ RECOMMENDED', protocol: 'freematics', port: '5170' },
    { device: 'Coban TK103-2B', protocol: 'gps103', port: '5001' },
    { device: 'Concox GT02A', protocol: '-', port: 'clones' },
    { device: 'Concox GT02A', protocol: 'gt06', port: '5023' },
  ]);
});

test('reports the duplicates and the rows that name no protocol instead of resolving them', () => {
  const s = summarise(parseDeviceTable(HTML).rows);
  assert.equal(s.rows, 4);
  assert.equal(s.distinctNames, 3);
  assert.equal(s.duplicateNames, 1);
  assert.equal(s.duplicateRows, 1);
  assert.equal(s.protocols, 3); // freematics, gps103, gt06 — "-" is not a protocol
  assert.equal(s.noProtocolRows, 1);
});

test('sorts the table so a regenerated file is byte-identical', () => {
  const tsv = toTsv(parseDeviceTable(HTML).rows);
  assert.equal(tsv.split('\n')[0], 'device\tprotocol\tport');
  assert.match(tsv, /^Coban TK103-2B\t/m);
  assert.ok(tsv.indexOf('Coban TK103-2B') < tsv.indexOf('Concox GT02A'));
});

test('refuses a page it cannot parse instead of writing an empty table', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'devices-'));
  try {
    const src = path.join(dir, 'empty.html');
    writeFileSync(src, '<html><body><p>Nothing here</p></body></html>');
    const out = path.join(dir, 'devices.tsv');
    let err;
    try {
      execFileSync(process.execPath, [script, '--source', src, '--out', out], { encoding: 'utf8', stdio: 'pipe' });
    } catch (e) {
      err = e;
    }
    assert.ok(err, 'expected the run to fail');
    assert.equal(err.status, 2);
    // The page has no device table at all: the parser names what it looked for instead of writing an
    // empty table that would later read as "the page has no devices".
    assert.match(String(err.stderr), /no Device\/Protocol\/Port table/);
    assert.equal(existsSync(out), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--check passes on the file it just wrote and fails when the file is edited', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'devices-'));
  try {
    const src = path.join(dir, 'page.html');
    const out = path.join(dir, 'devices.tsv');
    writeFileSync(src, HTML);
    execFileSync(process.execPath, [script, '--source', src, '--out', out], { encoding: 'utf8' });
    const ok = execFileSync(process.execPath, [script, '--source', src, '--out', out, '--check'], { encoding: 'utf8' });
    assert.match(ok, /"drift": 0/);
    writeFileSync(out, readFileSync(out, 'utf8').replace('Coban TK103-2B', 'Coban TK103-2B (edited)'));
    let err;
    try {
      execFileSync(process.execPath, [script, '--source', src, '--out', out, '--check'], { encoding: 'utf8', stdio: 'pipe' });
    } catch (e) {
      err = e;
    }
    assert.ok(err, 'expected the check to fail');
    assert.equal(err.status, 1);
    assert.match(String(err.stderr), /does not match the source page/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('only the Device/Protocol/Port table is read, not every three-cell row on the page', () => {
  // A news table above the device table: three cells, and the first version of this parser read it as
  // a device named after a date with a protocol called "Link".
  const page = `<table><tr><th>Date</th><th>Title</th><th>Link</th></tr>
    <tr><td>2026-01-01</td><td>New release</td><td>read</td></tr></table>
    <table><tr><th>Device</th><th>Protocol</th><th>Port</th></tr>
    <tr><td>Teltonika FMB920</td><td>teltonika</td><td>5027</td></tr></table>`;
  const { rows, problems } = parseDeviceTable(page);
  assert.deepEqual(rows, [{ device: 'Teltonika FMB920', protocol: 'teltonika', port: '5027' }]);
  assert.deepEqual(problems, []);
});

test('a page with no device table is an error, not an empty catalog', () => {
  assert.throws(() => parseDeviceTable('<table><tr><td>a</td><td>b</td><td>c</td></tr></table>'), /no Device\/Protocol\/Port table/);
});

test('a row missing a cell is reported, not dropped in silence', () => {
  const page = `<table><tr><th>Device</th><th>Protocol</th><th>Port</th></tr>
    <tr><td>Teltonika FMB920</td><td>teltonika</td><td>5027</td></tr>
    <tr><td>Coban TK103</td><td>gps103</td></tr></table>`;
  const { rows, problems } = parseDeviceTable(page);
  assert.equal(rows.length, 1);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].reason, 'incomplete-row');
});

test('a protocol the registry does not know, or a port that disagrees with it, is reported', () => {
  const registry = new Map([
    ['teltonika', { id: 'teltonika', port: 5027 }],
    ['gt06', { id: 'gt06', port: 5023 }],
  ]);
  const rows = [
    { device: 'Teltonika FMB920', protocol: 'teltonika', port: '5027' }, // fine
    { device: 'Made up', protocol: 'not-a-protocol', port: '5000' }, // unknown protocol
    { device: 'Concox GT06N', protocol: 'gt06', port: '9999' }, // port disagrees
    { device: 'Xexun TK103', protocol: '-', port: 'clones' }, // a group, kept for classification
  ];
  const invalid = validateRows(rows, registry);
  assert.deepEqual(invalid.map((r) => [r.device, r.reason]), [
    ['Made up', 'unknown-protocol'],
    ['Concox GT06N', 'port-mismatch'],
  ]);
  assert.equal(invalid[1].expected, 5023);
});

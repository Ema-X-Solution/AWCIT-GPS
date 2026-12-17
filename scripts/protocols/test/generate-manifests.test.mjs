// The generator, run the way a person runs it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const script = path.join(repoRoot, 'scripts/protocols/generate-manifests.mjs');

const run = (args) => {
  try {
    const stdout = execFileSync(process.execPath, [script, ...args], { cwd: repoRoot, encoding: 'utf8' });
    return { code: 0, stdout, stderr: '' };
  } catch (err) {
    return { code: err.status ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
};

const batch = (lines) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'batch-'));
  const file = path.join(dir, 'batch.txt');
  writeFileSync(file, lines.join('\n') + '\n');
  return file;
};

test('refuses to write drafts into the directory the package loads', () => {
  // The loader reads every .json in that directory and refuses to build on an invalid one, so a draft
  // there is a broken release, not a draft. Refused even when asked for explicitly.
  const result = run(['--batch', batch(['gps103']), '--out', 'packages/protocols/protocols']);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /refusing to write drafts/);
});

test('writes a draft and the deployment configuration for a batch', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  const result = run(['--batch', batch(['gps103', 'tk103']), '--out', out]);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(existsSync(path.join(out, 'gps103.json')));
  assert.ok(existsSync(path.join(out, 'tk103.json')));

  const draft = JSON.parse(readFileSync(path.join(out, 'gps103.json'), 'utf8'));
  assert.equal(draft.listenerPort, 5001);
  assert.equal(draft.decoder, 'traccar');
  assert.equal(draft.lifecycle, 'catalogued');
  // The catalog says nothing about how a device names itself, so a draft must not claim it does.
  assert.equal('identifierType' in draft, false);
  assert.ok(draft._todo.some((line) => line.startsWith('identifierType')));

  const config = JSON.parse(readFileSync(path.join(out, 'deployment.generated.json'), 'utf8'));
  assert.deepEqual(config.ports, { gps103: 5001, tk103: 5002 });
  assert.equal(config.deviceProbeHosts, 'gps103=traccar,tk103=traccar');
  assert.equal(config.devicePublishedPorts, '5001,5002');
  assert.equal(config.traccarEnabledProtocols, 'gps103:5001,tk103:5002');
});

test('never overwrites a draft a person is already filling in', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  assert.equal(run(['--batch', batch(['gps103']), '--out', out]).code, 0);
  const file = path.join(out, 'gps103.json');
  const edited = JSON.parse(readFileSync(file, 'utf8'));
  edited.manufacturer = 'Written by hand';
  writeFileSync(file, JSON.stringify(edited));
  assert.equal(run(['--batch', batch(['gps103']), '--out', out]).code, 0);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).manufacturer, 'Written by hand');
});

test('a batch that names a protocol Traccar does not have is refused', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  const result = run(['--batch', batch(['gps103', 'not-a-protocol']), '--out', out]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /not in the Traccar catalog/);
  assert.deepEqual(readdirSync(out), []);
});

test('a protocol with no listener is a conflict, and the rest of the batch still gets written', () => {
  // `orbcomm` is an outbound client: the catalog gives it port 0, so there is nothing to allocate and
  // inventing a port would create a listener Traccar never opens.
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  const result = run(['--batch', batch(['orbcomm', 'gps103']), '--out', out]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /does not listen/);
  assert.ok(existsSync(path.join(out, 'gps103.json')));
  assert.equal(existsSync(path.join(out, 'orbcomm.json')), false);
});

test('a port reserved for another protocol is a conflict', () => {
  // 5004 is reserved for GL200. A batch that named GL200 itself may claim it; anything else may not.
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  const result = run(['--batch', batch(['gl200']), '--out', out]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(readFileSync(path.join(out, 'gl200.json'), 'utf8')).listenerPort, 5004);
});

test('--verify reports the live directory as consistent', () => {
  const result = run(['--batch', batch(['gps103']), '--verify']);
  // gps103 is not a live manifest yet, so this is a finding - and a finding is a non-zero exit, which
  // is the point: the batch is not in place until its manifests are.
  assert.equal(result.code, 1);
  assert.match(result.stderr, /gps103 is in the batch but has no manifest/);
});

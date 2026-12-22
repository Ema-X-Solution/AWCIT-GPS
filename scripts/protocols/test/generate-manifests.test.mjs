// The generator, run the way a person runs it: a batch, a second batch, and the checks in between.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const require = createRequire(path.join(repoRoot, 'package.json'));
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

const config = (dir) => JSON.parse(readFileSync(path.join(dir, 'deployment.generated.json'), 'utf8'));

test('refuses to write drafts into the directory the package loads', () => {
  const result = run(['--batch', batch(['gps103']), '--out', 'packages/protocols/protocols']);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /refusing to write drafts/);
});

test('writes a draft and a deployment configuration that keeps what is already published', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  const result = run(['--batch', batch(['gps103', 'tk103']), '--out', out]);
  assert.equal(result.code, 0, result.stderr);

  const draft = JSON.parse(readFileSync(path.join(out, 'gps103.json'), 'utf8'));
  assert.equal(draft.listenerPort, 5001);
  assert.equal(draft.decoder, 'traccar');
  assert.equal(draft.lifecycle, 'catalogued');
  assert.equal('identifierType' in draft, false);
  assert.ok(draft._todo.some((line) => line.startsWith('identifierType')));

  // The configuration is the repository's, not the batch's: adding a protocol must not drop GT06 or
  // Teltonika from the addresses and ports the deployment already uses.
  const generated = config(out);
  assert.equal(generated.ports.gt06, 5023);
  assert.equal(generated.ports.teltonika, 5027);
  assert.equal(generated.ports.gps103, 5001);
  assert.match(generated.deviceProbeHosts, /gt06=traccar/);
  // Since 2026-12-22 Teltonika is decoded by Traccar too, so the probe address that really answers on
  // 5027 is Traccar's (docs/TELTONIKA-VIA-TRACCAR.md). A probe host that still said `ingest` would
  // measure a container that no longer binds the port.
  assert.match(generated.deviceProbeHosts, /teltonika=traccar/);
  assert.match(generated.deviceProbeHosts, /gps103=traccar/);
  // A catalogued draft is not published: only what the manifests declare public is.
  assert.equal(generated.devicePublishedPorts, '5023,5027');
  // Both promised ports are Traccar's now, so both are in its enabled list; a draft being made public
  // still does not add itself.
  assert.equal(generated.traccarEnabledProtocols, 'gt06:5023,teltonika:5027');
});

test('a second batch does not erase the first', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  assert.equal(run(['--batch', batch(['gps103', 'tk103']), '--out', out]).code, 0);
  assert.equal(run(['--batch', batch(['gl100', 't55']), '--out', out]).code, 0);

  const generated = config(out);
  for (const [id, port] of [['gps103', 5001], ['tk103', 5002], ['gl100', 5003], ['t55', 5005]]) {
    assert.equal(generated.ports[id], port, `${id} survived both batches`);
  }
  assert.equal(generated.ports.gt06, 5023);
  assert.equal(generated.ports.teltonika, 5027);
  // four drafts, the configuration, and the previous configuration kept as history
  assert.equal(readdirSync(out).filter((f) => f.endsWith('.json') && !f.startsWith('deployment.')).length, 4);
  assert.ok(existsSync(path.join(out, 'deployment.generated.json')));
  assert.ok(existsSync(path.join(out, 'deployment.generated.previous.json')));
});

test('three batches in one directory, verified after each, with no invented protocol', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  const batches = [['gps103', 'tk103'], ['gl100', 't55'], ['xexun', 'totem']];
  const expected = {};
  for (const ids of batches) {
    const result = run(['--batch', batch(ids), '--out', out]);
    assert.equal(result.code, 0, result.stderr);
    for (const id of ids) expected[id] = JSON.parse(readFileSync(path.join(out, `${id}.json`), 'utf8')).listenerPort;
    const verify = run(['--verify', '--config', path.join(out, 'deployment.generated.json')]);
    assert.equal(verify.code, 0, verify.stderr);
  }
  const generated = config(out);
  // Every protocol named exactly once, no `undefined` key, and nothing nobody asked for. The
  // published directory is what the configuration has to keep, so the expectation is read from it
  // rather than restated here: a list written by hand goes stale the moment a batch is published
  // and then fails on a legitimate addition instead of on an invented protocol.
  const publishedDir = path.join(repoRoot, 'packages/protocols/protocols');
  const published = readdirSync(publishedDir)
    .filter((file) => file.endsWith('.json'))
    .map((file) => JSON.parse(readFileSync(path.join(publishedDir, file), 'utf8')).id);
  const wanted = [...new Set([...published, ...Object.keys(expected)])].sort();
  assert.deepEqual(Object.keys(generated.ports).sort(), wanted);
  assert.equal(Object.values(generated.ports).filter((p) => typeof p !== 'number').length, 0);
  for (const [id, port] of Object.entries(expected)) assert.equal(generated.ports[id], port);
  const probeIds = generated.deviceProbeHosts.split(',').map((pair) => pair.split('=')[0]);
  assert.deepEqual(probeIds.sort(), wanted);
  assert.equal(probeIds.includes('undefined'), false);
});

test('a draft edited to public does not decide production before it is approved', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  assert.equal(run(['--batch', batch(['gps103']), '--out', out]).code, 0);
  // A person sets `public: true` in the draft by hand. It is still a proposal: the production port list
  // and the production Traccar list come from the live directory, not from a draft.
  const file = path.join(out, 'gps103.json');
  const draft = JSON.parse(readFileSync(file, 'utf8'));
  draft.public = true;
  draft.lifecycle = 'tested';
  writeFileSync(file, JSON.stringify(draft));
  assert.equal(run(['--batch', batch(['t55']), '--out', out]).code, 0);

  const generated = config(out);
  assert.equal(generated.devicePublishedPorts, '5023,5027');
  // Both promised ports are Traccar's now, so both are in its enabled list; a draft being made public
  // still does not add itself.
  assert.equal(generated.traccarEnabledProtocols, 'gt06:5023,teltonika:5027');
  // The lab list may name it: that is where an unapproved protocol is exercised.
  assert.match(generated.traccarEnabledProtocolsForLab, /gps103:5001/);
  const verify = run(['--verify', '--config', path.join(out, 'deployment.generated.json')]);
  assert.equal(verify.code, 0, verify.stderr);
});

test('a file in the drafts directory that is not a manifest stops the run', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  assert.equal(run(['--batch', batch(['gps103']), '--out', out]).code, 0);
  writeFileSync(path.join(out, 'notes.json'), JSON.stringify({ note: 'not a manifest' }));
  const result = run(['--batch', batch(['t55']), '--out', out]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /neither a manifest nor a draft/);
});

test('a manifest with a port that is not a port, or a protocol the catalog does not know, stops the run', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  assert.equal(run(['--batch', batch(['gps103']), '--out', out]).code, 0);

  const portFile = path.join(out, 'gps103.json');
  const draft = JSON.parse(readFileSync(portFile, 'utf8'));
  writeFileSync(portFile, JSON.stringify({ ...draft, listenerPort: 70000 }));
  const badPort = run(['--batch', batch(['t55']), '--out', out]);
  assert.equal(badPort.code, 1);
  assert.match(badPort.stderr, /listenerPort 70000 is not a port/);

  writeFileSync(portFile, JSON.stringify({ ...draft, id: 'not-a-protocol' }));
  const badId = run(['--batch', batch(['t55']), '--out', out]);
  assert.equal(badId.code, 1);
  assert.match(badId.stderr, /not a protocol in the Traccar catalog/);
});

test('the same protocol defined twice in one directory stops the run', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  assert.equal(run(['--batch', batch(['gps103']), '--out', out]).code, 0);
  const draft = JSON.parse(readFileSync(path.join(out, 'gps103.json'), 'utf8'));
  writeFileSync(path.join(out, 'gps103-copy.json'), JSON.stringify(draft));
  const result = run(['--batch', batch(['t55']), '--out', out]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /gps103 is defined twice/);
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

test('a protocol our own ingest decodes cannot go into Traccar s list', () => {
  // The rule is about the registry: a protocol we decode has no Traccar row to enable, so naming it in
  // Traccar's list is a request Traccar cannot honour. Since 2026-12-22 no shipped protocol is decoded
  // by our ingest (Teltonika moved to the gateway on 5027), so no batch can trigger the refusal any
  // more - but the guard has to stay, because the next protocol we decode directly meets it again.
  // Both halves are asserted: the guard is still in the generator, and the registry that makes it
  // unreachable today is empty of direct protocols.
  const source = readFileSync(script, 'utf8');
  assert.match(source, /decoded by our ingest, so they cannot go in Traccar's list/);
  const { PROTOCOLS } = require('@awcit/protocols');
  assert.deepEqual(PROTOCOLS.filter((p) => p.decoder === 'awcit-ingest').map((p) => p.id), []);
});

test('a conflict writes the sound drafts and no deployment configuration at all', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  const result = run(['--batch', batch(['orbcomm', 'gps103']), '--out', out]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /does not listen/);
  assert.ok(existsSync(path.join(out, 'gps103.json')));
  assert.equal(existsSync(path.join(out, 'orbcomm.json')), false);
  // A partial configuration would look like the deployment's full picture while missing a protocol.
  assert.equal(existsSync(path.join(out, 'deployment.generated.json')), false);
});

test('the protocol a port is reserved for may claim it', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  assert.equal(run(['--batch', batch(['gl200']), '--out', out]).code, 0);
  assert.equal(JSON.parse(readFileSync(path.join(out, 'gl200.json'), 'utf8')).listenerPort, 5004);
});

// --- --verify: each of the four values, changed on its own, has to be caught ----------------------
const withConfig = (mutate) => {
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  assert.equal(run(['--batch', batch(['gps103']), '--out', out]).code, 0);
  const file = path.join(out, 'deployment.generated.json');
  const generated = JSON.parse(readFileSync(file, 'utf8'));
  mutate(generated);
  writeFileSync(file, JSON.stringify(generated));
  return run(['--verify', '--config', file]);
};

test('--verify passes on a configuration the generator just wrote', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  assert.equal(run(['--batch', batch(['gps103']), '--out', out]).code, 0);
  const result = run(['--verify', '--config', path.join(out, 'deployment.generated.json')]);
  assert.equal(result.code, 0, result.stderr);
});

test('a configuration from an earlier run is marked superseded, not left looking current', () => {
  const out = mkdtempSync(path.join(tmpdir(), 'drafts-'));
  assert.equal(run(['--batch', batch(['gps103']), '--out', out]).code, 0);
  // A failed batch must not leave the previous file readable as this run's result.
  assert.equal(run(['--batch', batch(['orbcomm']), '--out', out]).code, 1);
  const config = JSON.parse(readFileSync(path.join(out, 'deployment.generated.json'), 'utf8'));
  assert.equal(config.superseded, true);
  assert.ok(existsSync(path.join(out, 'deployment.generated.previous.json')));
  const verify = run(['--verify', '--config', path.join(out, 'deployment.generated.json')]);
  assert.equal(verify.code, 2);
  assert.match(verify.stderr, /superseded/);
});

test('--verify refuses an extra published port nobody asked for', () => {
  const result = withConfig((generated) => {
    generated.devicePublishedPorts = `${generated.devicePublishedPorts},5999`;
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /5999 is in the configuration and no public manifest asks for it/);
});

test('--verify refuses a protocol in the probe addresses that no manifest names', () => {
  const result = withConfig((generated) => {
    generated.deviceProbeHosts = `${generated.deviceProbeHosts},ghost=traccar`;
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /ghost is in the configuration and no manifest asks for it/);
});

test('--verify refuses a protocol named twice with different addresses', () => {
  const result = withConfig((generated) => {
    generated.deviceProbeHosts = `${generated.deviceProbeHosts},gt06=ingest`;
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /gt06 appears twice/);
});

test('--verify refuses a lab-only protocol in the production Traccar list', () => {
  // `gl200` is catalogued and not public: naming it here would open a listener inside the production
  // gateway for a protocol this deployment does not publish.
  const result = withConfig((generated) => {
    generated.traccarEnabledProtocols = `${generated.traccarEnabledProtocols},gl200:5004`;
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /gl200 is in the configuration and no manifest asks for it/);
});

test('--verify catches a port that disagrees with the manifest', () => {
  const result = withConfig((generated) => {
    generated.ports.teltonika = 5999;
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /ports: teltonika is 5999 in the configuration, expected 5027/);
});

test('--verify catches a probe address that does not follow the decoder', () => {
  const result = withConfig((generated) => {
    generated.deviceProbeHosts = generated.deviceProbeHosts.replace('teltonika=traccar', 'teltonika=ingest');
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /DEVICE_PROBE_HOSTS: teltonika is ingest in the configuration, expected traccar/);
});

test('--verify catches a public protocol missing from DEVICE_PUBLISHED_PORTS', () => {
  const result = withConfig((generated) => {
    generated.devicePublishedPorts = '5023';
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /DEVICE_PUBLISHED_PORTS: 5027 is missing from the configuration/);
});

test('--verify catches a served protocol missing from the Traccar list', () => {
  const result = withConfig((generated) => {
    generated.traccarEnabledProtocols = '';
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /TRACCAR_ENABLED_PROTOCOLS: gt06 is missing from the configuration/);
});

test('--verify catches a protocol that is not public but published anyway', () => {
  const result = withConfig((generated) => {
    generated.devicePublishedPorts = `${generated.devicePublishedPorts},5001`;
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /DEVICE_PUBLISHED_PORTS: 5001 is in the configuration and no public manifest asks for it/);
});

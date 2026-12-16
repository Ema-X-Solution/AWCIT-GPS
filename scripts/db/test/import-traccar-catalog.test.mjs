// The catalog generator, against a source tree small enough to read.
//
// The point of these cases is not the two fake protocols: it is that the facts are read from the
// shape Traccar actually has (the port table in ProtocolConfig, the connectors and command lists in
// each protocol class, the command strings in Command.java), that the output is deterministic, and
// that --check fails when what we ship stops matching the tree it claims to come from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../import-traccar-catalog.mjs');

function fakeTree() {
  const root = mkdtempSync(path.join(tmpdir(), 'traccar-src-'));
  const java = path.join(root, 'src/main/java/org/traccar');
  mkdirSync(path.join(java, 'config'), { recursive: true });
  mkdirSync(path.join(java, 'model'), { recursive: true });
  mkdirSync(path.join(java, 'protocol'), { recursive: true });

  writeFileSync(
    path.join(java, 'config/ProtocolConfig.java'),
    `class ProtocolConfig {
      static { put(BarProtocol.class, 5002); put(FooProtocol.class, 5001); put(SoloProtocol.class, 0); }
    }`,
  );
  writeFileSync(
    path.join(java, 'model/Command.java'),
    `class Command {
      public static final String TYPE_CUSTOM = "custom";
      public static final String TYPE_ENGINE_STOP = "engineStop";
      public static final String TYPE_ENGINE_RESUME = "engineResume";
      public static final String TYPE_REBOOT_DEVICE = "rebootDevice";
    }`,
  );
  writeFileSync(
    path.join(java, 'protocol/FooProtocol.java'),
    `public class FooProtocol extends BaseProtocol {
      public FooProtocol(Config config) {
        setSupportedDataCommands(Command.TYPE_CUSTOM, Command.TYPE_ENGINE_STOP);
        addServer(new TrackerServer(config, getName(), false) {
          protected void addProtocolHandlers(PipelineBuilder pipeline, Config config) {}
        });
        addServer(new TrackerServer(config, getName(), true) {
          protected void addProtocolHandlers(PipelineBuilder pipeline, Config config) {}
        });
      }
    }`,
  );
  writeFileSync(
    path.join(java, 'protocol/BarProtocol.java'),
    `public class BarProtocol extends BaseProtocol {
      public BarProtocol(Config config) {
        setSupportedTextCommands(Command.TYPE_REBOOT_DEVICE);
        addServer(new TrackerServer(config, getName(), false) {
          protected void addProtocolHandlers(PipelineBuilder pipeline, Config config) {
            pipeline.addLast(new HttpRequestDecoder());
          }
        });
      }
    }`,
  );
  writeFileSync(
    path.join(java, 'protocol/SoloProtocol.java'),
    `public class SoloProtocol extends BaseProtocol {
      public SoloProtocol(Config config) {
        addClient(new TrackerClient(getName()));
      }
    }`,
  );
  writeFileSync(path.join(root, 'build.gradle'), "version = '9.9.9'\n");
  return root;
}

function run(args) {
  return execFileSync(process.execPath, [script, ...args], { encoding: 'utf8' });
}

test('reads the port table, the connectors and the command lists from the tree', () => {
  const root = fakeTree();
  const out = mkdtempSync(path.join(tmpdir(), 'catalog-'));
  try {
    const tsv = path.join(out, 'protocols.tsv');
    const ts = path.join(out, 'catalog.generated.ts');
    const summary = JSON.parse(run(['--source', root, '--version', '9.9.9', '--out', tsv, '--emit-ts', ts]));
    assert.equal(summary.protocols, 3);
    assert.equal(summary.withPort, 2);
    assert.equal(summary.udpOnly, 0);
    assert.equal(summary.http, 1);
    assert.equal(summary.outbound, 1);

    const lines = readFileSync(tsv, 'utf8').trim().split('\n');
    assert.equal(lines[0], 'protocol\tdefault_port\ttcp_server\tudp_server\thttp\toutbound_client\tdata_commands\ttext_commands');
    // Sorted by port, so the protocol that does not listen (0) comes first.
    assert.deepEqual(lines.slice(1), [
      'solo\t0\tno\tno\tno\tyes\t\t',
      'foo\t5001\tyes\tyes\tno\tno\tcustom engineStop\t',
      'bar\t5002\tyes\tno\tyes\tno\t\trebootDevice',
    ]);
    // The generated module says the same thing, in the shape the registry reads.
    const module = readFileSync(ts, 'utf8');
    assert.match(module, /TRACCAR_CATALOG_VERSION = '9\.9\.9'/);
    assert.match(module, /id: 'foo', port: 5001, transport: \{ tcp: true, udp: true, http: false, outbound: false \}/);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test('is deterministic, and --check refuses a table that no longer matches the tree', () => {
  const root = fakeTree();
  const out = mkdtempSync(path.join(tmpdir(), 'catalog-'));
  try {
    const tsv = path.join(out, 'protocols.tsv');
    const ts = path.join(out, 'catalog.generated.ts');
    const args = ['--source', root, '--version', '9.9.9', '--out', tsv, '--emit-ts', ts];
    run(args);
    const first = readFileSync(tsv, 'utf8');
    run(args);
    assert.equal(readFileSync(tsv, 'utf8'), first, 'the same tree must produce the same table');

    // A hand-edited row is exactly the drift the check exists for.
    writeFileSync(tsv, first.replace('foo\t5001', 'foo\t5999'));
    assert.throws(() => run([...args, '--check']), (error) => error.status === 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test('refuses a tree whose shape it does not understand instead of writing an empty catalog', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'traccar-src-'));
  try {
    const java = path.join(root, 'src/main/java/org/traccar');
    mkdirSync(path.join(java, 'config'), { recursive: true });
    mkdirSync(path.join(java, 'model'), { recursive: true });
    mkdirSync(path.join(java, 'protocol'), { recursive: true });
    writeFileSync(path.join(java, 'config/ProtocolConfig.java'), 'class ProtocolConfig {}');
    writeFileSync(path.join(java, 'model/Command.java'), 'class Command {}');
    assert.throws(() => run(['--source', root, '--version', '9.9.9', '--out', path.join(root, 'x.tsv'), '--emit-ts', path.join(root, 'x.ts')]), (error) => error.status === 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('refuses a version label that the source tree does not carry', () => {
  const root = fakeTree();
  writeFileSync(path.join(root, 'build.gradle'), "version = '6.18.1'\n");
  const out = mkdtempSync(path.join(tmpdir(), 'catalog-'));
  try {
    // The tree is 6.18.1; asking for the file to be labelled 6.18.2 would ship one release's rows
    // under another release's name.
    let err;
    try {
      execFileSync(process.execPath, [script, '--source', root, '--version', '6.18.2', '--out', path.join(out, 'p.tsv')], {
        encoding: 'utf8',
        stdio: 'pipe',
      });
    } catch (e) {
      err = e;
    }
    assert.ok(err, 'expected the run to fail');
    assert.equal(err.status, 2);
    assert.match(String(err.stderr), /does not match the source tree, which is 6\.18\.1/);
    assert.equal(existsSync(path.join(out, 'p.tsv')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test('refuses a tree with no version of its own, whatever --version says', () => {
  // Without build.gradle there is nothing to confirm the label against, so the label would be a
  // person's word about another system. That is the mistake --version is here to prevent.
  const root = fakeTree();
  rmSync(path.join(root, 'build.gradle'), { force: true });
  const out = mkdtempSync(path.join(tmpdir(), 'catalog-'));
  try {
    let err;
    try {
      execFileSync(process.execPath, [script, '--source', root, '--version', '9.9.9', '--out', path.join(out, 'p.tsv')], {
        encoding: 'utf8',
        stdio: 'pipe',
      });
    } catch (e) {
      err = e;
    }
    assert.ok(err, 'expected the run to fail');
    assert.equal(err.status, 2);
    assert.match(String(err.stderr), /--version cannot supply it/);
    assert.equal(existsSync(path.join(out, 'p.tsv')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

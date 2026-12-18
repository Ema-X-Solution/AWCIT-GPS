// Raises a named set of protocols to `enabled` **inside a lab image only**.
//
//   node scripts/protocols/lab-manifests.mjs --enable gps103,tk103,...
//
// `catalogued` means "Traccar decodes it, we have never run it" and it is refused for registration, so
// a lab that wants to drive a protocol end to end cannot start from it. `enabled` is the state that
// means exactly what the lab needs - switched on here, usable for registration, nothing yet proven -
// and it is the state the lab image should carry, not `tested`, which is a claim about proof that the
// lab has not produced yet.
//
// This script exists so the raise happens in the image build and nowhere else: the branch's manifests
// stay `catalogued` until a protocol has actually passed, and the evidence that moves one to `tested`
// is written afterwards, by hand, with what was measured.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = path.join(repoRoot, 'packages/protocols/protocols');

const args = process.argv.slice(2);
const i = args.indexOf('--enable');
if (i < 0 || !args[i + 1]) {
  console.error('usage: lab-manifests.mjs --enable id,id,...');
  process.exit(2);
}
const wanted = args[i + 1].split(',').map((s) => s.trim()).filter(Boolean);
const files = new Map(readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => [f.replace(/\.json$/, ''), f]));
const missing = wanted.filter((id) => !files.has(id));
if (missing.length > 0) {
  console.error(`no manifest for: ${missing.join(', ')}`);
  process.exit(2);
}
let changed = 0;
for (const id of wanted) {
  const file = path.join(dir, files.get(id));
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  if (manifest.lifecycle === 'enabled') continue;
  if (manifest.lifecycle !== 'catalogued') {
    console.error(`${id}: lifecycle is "${manifest.lifecycle}"; this script only raises catalogued to enabled`);
    process.exit(2);
  }
  manifest.lifecycle = 'enabled';
  manifest.notes = `${manifest.notes ?? ''} LAB IMAGE ONLY: lifecycle raised from catalogued to enabled so the lab can register a device of it. Not to be merged.`.trim();
  writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
  changed += 1;
}
console.log(`lab image: ${changed} manifest(s) raised to enabled (${wanted.join(', ')})`);

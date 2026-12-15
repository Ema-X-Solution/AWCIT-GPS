// Every operational script has to parse.
//
// A syntax error in a script nobody imports is invisible to the test suites and to the build: it was
// found in compare.mjs only after its numbers had already been reported, because the tests exercised
// the module it imports and never the script itself. This walks every .mjs under scripts/ and parses
// it, so a script that cannot run cannot pass CI.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const scripts = join(root, 'scripts');

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : walk(path);
    return path.endsWith('.mjs') ? [path] : [];
  });

const files = walk(scripts).sort();
const broken = [];
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) broken.push({ file: file.slice(root.length), error: (result.stderr || '').trim() });
}

if (broken.length > 0) {
  for (const b of broken) console.error(`✖ ${b.file}\n${b.error}\n`);
  console.error(`${broken.length} of ${files.length} script(s) do not parse`);
  process.exit(1);
}
process.stdout.write(`${files.length} script(s) parse\n`);

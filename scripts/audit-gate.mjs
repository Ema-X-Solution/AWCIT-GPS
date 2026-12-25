// Fails the build on a critical advisory, and only on that: when the registry does not answer there is no
// finding to act on, and an outage there must not hold a release. It is tried three times, then reported.
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

/** 'critical', 'clean', or 'unavailable' when the output is not an audit report. */
export function readAudit(output) {
  let report;
  try { report = JSON.parse(output); } catch { return 'unavailable'; }
  const counts = report?.metadata?.vulnerabilities;
  if (typeof counts?.critical !== 'number') return 'unavailable';
  return counts.critical > 0 ? 'critical' : 'clean';
}

async function main() {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { stdout } = spawnSync('npm audit --json', { shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const result = readAudit(stdout ?? '');
    if (result === 'clean') return console.log('npm audit: no critical advisory');
    if (result === 'critical') {
      console.error('npm audit: critical advisory found; run `npm audit` for the details');
      process.exitCode = 1;
      return;
    }
    if (attempt < 3) await delay(attempt * 5000);
  }
  console.log('::warning::npm audit could not reach the registry, so advisories were not checked in this run');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

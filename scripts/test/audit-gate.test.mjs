import assert from 'node:assert/strict';
import test from 'node:test';
import { readAudit } from '../audit-gate.mjs';

const report = (critical) => JSON.stringify({ metadata: { vulnerabilities: { high: 4, critical } } });

test('only a critical advisory blocks', () => {
  assert.equal(readAudit(report(0)), 'clean');
  assert.equal(readAudit(report(1)), 'critical');
});

test('no answer from the registry is neither clean nor a finding', () => {
  for (const output of ['', 'npm error ECONNRESET', '{"message":"request failed"}', 'null']) assert.equal(readAudit(output), 'unavailable');
});

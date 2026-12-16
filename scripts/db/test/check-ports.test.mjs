// The inventory says what we listen on; compose says what is published. These are two files written
// by different people at different times, so the check that compares them is tested against the ways
// they can disagree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comparePorts, publishedPorts } from '../check-ports.mjs';

const inventory = [
  { protocol: 'gt06', port: 5023, owner: 'traccar', catalogTransports: ['tcp'], awcitTransports: ['tcp'] },
  { protocol: 'teltonika', port: 5027, owner: 'awcit-ingest', catalogTransports: ['tcp', 'udp'], awcitTransports: ['tcp'] },
];

test('reads the short port form compose uses here', () => {
  assert.deepEqual(publishedPorts('    ports: ["5027:5027"] # a comment\n'), [5027]);
  assert.deepEqual(publishedPorts('    ports: ["5027:5027", "8080:80"]\n'), [5027, 8080]);
});

test('agrees when compose publishes exactly the port we own', () => {
  assert.deepEqual(comparePorts(inventory, '    ports: ["5027:5027"]\n'), []);
});

test('reports a port the inventory owns that compose never publishes', () => {
  const problems = comparePorts(inventory, '    ports: []\n');
  assert.deepEqual(problems, ['teltonika is enabled on 5027 but compose publishes no such port']);
});

test('reports a published port nothing in the inventory accounts for', () => {
  const problems = comparePorts(inventory, '    ports: ["5027:5027", "9000:9000"]\n');
  assert.deepEqual(problems, ['compose publishes 9000, which no enabled protocol in the inventory owns']);
});

test("reports publishing Traccar's port from our compose", () => {
  const problems = comparePorts(inventory, '    ports: ["5027:5027", "5023:5023"]\n');
  assert.deepEqual(problems, ["compose publishes 5023, which the inventory assigns to traccar (gt06)"]);
});

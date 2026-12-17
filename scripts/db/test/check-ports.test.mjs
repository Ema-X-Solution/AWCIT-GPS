// The inventory says what we listen on; the compose files say what is published. These are written by
// different people at different times, so the check is tested against the ways they can disagree -
// including the ones a host-port-only check would pass: a mapping to the wrong container port, and a
// transport we do not accept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comparePorts, parseMapping, publishedPorts } from '../check-ports.mjs';

const inventory = [
  { protocol: 'gt06', port: 5023, owner: 'traccar', catalogTransports: ['tcp'], awcitTransports: ['tcp'], public: true },
  { protocol: 'teltonika', port: 5027, owner: 'awcit-ingest', catalogTransports: ['tcp', 'udp'], awcitTransports: ['tcp'], public: true },
];

const ourFile = (ports) => ({ file: 'docker-compose.yml', owner: 'awcit-ingest', text: ports });
const traccarFile = (ports) => ({ file: 'deploy/traccar/docker-compose.traccar.yml', owner: 'traccar', text: ports });

test('reads the inline list form', () => {
  assert.deepEqual(publishedPorts('    ports: ["5027:5027"] # a comment\n'), [
    { host: 5027, container: 5027, transport: 'unspecified' },
  ]);
});

test('reads the multi-line block form with transports, as the Traccar file writes it', () => {
  const text = [
    '    ports:',
    '      # GT06 only. One protocol, one port.',
    '      - "5023:5023/tcp"',
    '    environment:',
    '      TZ: UTC',
  ].join('\n');
  assert.deepEqual(publishedPorts(text), [{ host: 5023, container: 5023, transport: 'tcp' }]);
});

test('refuses a mapping it cannot read instead of skipping it', () => {
  assert.throws(() => parseMapping('5027'), /expected "host:container"/);
  assert.throws(() => parseMapping('5027:5027/sctp'), /unparsed transport/);
});

test('agrees when each file publishes exactly the ports it owns', () => {
  const problems = comparePorts(inventory, [
    ourFile('    ports: ["5027:5027"]\n'),
    traccarFile('    ports:\n      - "5023:5023/tcp"\n'),
  ]);
  assert.deepEqual(problems, []);
});

test('reports a host port mapped to the wrong container port', () => {
  const problems = comparePorts(inventory, [
    ourFile('    ports: ["5027:9999"]\n'),
    traccarFile('    ports:\n      - "5023:5023/tcp"\n'),
  ]);
  assert.deepEqual(problems, [
    'docker-compose.yml: 5027:9999 maps host 5027 to container 9999; teltonika listens on 5027',
    'docker-compose.yml: 5027:9999 sends traffic to container port 9999, but teltonika listens on 5027',
  ]);
});

test('reports publishing udp on a port we only accept tcp on', () => {
  const problems = comparePorts(inventory, [
    ourFile('    ports:\n      - "5027:5027/udp"\n'),
    traccarFile('    ports:\n      - "5023:5023/tcp"\n'),
  ]);
  assert.deepEqual(problems, ['docker-compose.yml: 5027:5027/udp publishes udp, but teltonika accepts tcp here']);
});

test("reports a Traccar port published from our own compose", () => {
  const problems = comparePorts(inventory, [
    ourFile('    ports: ["5027:5027", "5023:5023"]\n'),
    traccarFile('    ports:\n      - "5023:5023/tcp"\n'),
  ]);
  assert.deepEqual(problems, [
    "docker-compose.yml: 5023:5023 publishes gt06's port, which belongs to traccar, not to this file",
  ]);
});

test('reports a port the inventory owns that its file never publishes', () => {
  const problems = comparePorts(inventory, [ourFile('    ports: []\n'), traccarFile('    ports:\n      - "5023:5023/tcp"\n')]);
  assert.deepEqual(problems, ['teltonika is enabled on 5027 but docker-compose.yml publishes no such port']);
});

test('does not demand a production port for a protocol this deployment does not publish', () => {
  // A protocol proven in the lab, or one reachable only inside the network, is enabled and has a port
  // and is still not published here. Requiring a compose line for it would make the lab's proof need a
  // production change; what is actually open is DEVICE_PUBLISHED_PORTS, and readiness refuses a port
  // that is not in it.
  const labOnly = [
    ...inventory,
    { protocol: 'gl200', port: 5004, owner: 'traccar', catalogTransports: ['tcp', 'udp'], awcitTransports: ['tcp'], public: false },
  ];
  const problems = comparePorts(labOnly, [
    ourFile('    ports: ["5027:5027"]\n'),
    traccarFile('    ports:\n      - "5023:5023/tcp"\n'),
  ]);
  assert.deepEqual(problems, []);
});

test('reports a published port nothing in the inventory accounts for', () => {
  const problems = comparePorts(inventory, [
    ourFile('    ports: ["5027:5027", "9000:9000"]\n'),
    traccarFile('    ports:\n      - "5023:5023/tcp"\n'),
  ]);
  assert.deepEqual(problems, ['docker-compose.yml: 9000:9000 publishes a port no enabled protocol owns']);
});

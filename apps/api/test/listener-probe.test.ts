import { createServer, Server } from 'node:net';
import { ListenerProbe } from '../src/devices/listener-probe';

/**
 * The readiness check that cannot be faked by configuration.
 *
 * These cases are the whole reason the probe exists: a published port with nothing behind it must
 * answer "not healthy", and the only way to know is to connect.
 */
describe('listener probe', () => {
  const probe = new ListenerProbe();
  let server: Server;
  let port = 0;

  beforeAll(async () => {
    server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as { port: number }).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('answers true when something is listening', async () => {
    expect(await probe.probe(port)).toBe(true);
  });

  it('answers false when the port is published but nothing answers', async () => {
    // A port the kernel has just released: published in configuration, dead in practice.
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const closedPort = (closed.address() as { port: number }).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    expect(await probe.probe(closedPort, '127.0.0.1', 300)).toBe(false);
  });

  it('answers false for a port that is not a port', async () => {
    expect(await probe.probe(0)).toBe(false);
    expect(await probe.probe(-1)).toBe(false);
    expect(await probe.probe(70_000)).toBe(false);
  });

  it('answers false when the connection is not answered in time', async () => {
    // 203.0.113.0/24 is TEST-NET-3: reserved, routable nowhere, so the connect hangs until the timeout.
    expect(await probe.probe(9, '203.0.113.1', 200)).toBe(false);
  });
});

import { AddressInfo, Server, createServer } from 'node:net';
import { TcpListener, listenOnce } from '../src/tcp/tcp-listener.service';
import { FrameHandler } from '../src/processing/frame-handler.service';
import { DIRECT_TELTONIKA } from './helpers';

// The listener only hands the handler to a connection; nothing here opens one.
const handler = {} as FrameHandler;

/**
 * The manifest these tests open a listener with.
 *
 * Since 2026-12-22 every protocol this repository ships is decoded by Traccar, so a build started from
 * the shipped manifests opens nothing at all (that case is asserted in adapter-registry.test.ts). The
 * socket itself still has to bind, refuse and close correctly - it is the rollback path - so these
 * tests drive it with the direct Teltonika manifest explicitly.
 */
const DIRECT = [DIRECT_TELTONIKA];

/** Fails a test instead of letting jest's 30s timeout hide a promise that never settles. */
function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${what} did not settle in ${ms}ms`)), ms).unref()),
  ]);
}

describe('TcpListener', () => {
  it('opens two ephemeral listeners at the same time without colliding', async () => {
    const a = new TcpListener(handler);
    const b = new TcpListener(handler);
    try {
      await within(Promise.all([a.start(0, DIRECT), b.start(0, DIRECT)]), 5000, 'two ephemeral listeners');
      const ports = [...a.boundPorts(), ...b.boundPorts()];
      expect(ports).toHaveLength(2);
      expect(ports.every((p) => p > 0)).toBe(true);
      expect(new Set(ports).size).toBe(2);
    } finally {
      // In a finally block on purpose: a failed assertion above used to leave both servers listening,
      // and an open handle keeps jest alive for the whole run instead of failing one test.
      a.onApplicationShutdown();
      b.onApplicationShutdown();
    }
  });

  it('does not take the production device port in ephemeral mode', async () => {
    const probe = createServer();
    const free = await new Promise<boolean>((resolve) => {
      probe.once('error', () => resolve(false));
      probe.listen(5027, '127.0.0.1', () => resolve(true));
    });
    if (!free) {
      // Something else on this machine holds 5027; the assertion cannot mean anything here.
      probe.close();
      return;
    }
    probe.close();

    const listener = new TcpListener(handler);
    try {
      await within(listener.start(0, DIRECT), 5000, 'ephemeral listener');
      const stillFree = await new Promise<boolean>((resolve) => {
        const check = createServer();
        check.once('error', () => resolve(false));
        check.listen(5027, '127.0.0.1', () => check.close(() => resolve(true)));
      });
      expect(stillFree).toBe(true);
    } finally {
      listener.onApplicationShutdown();
    }
  });

  it('opens nothing at all when no protocol of ours names a port', async () => {
    const listener = new TcpListener(handler);
    // The shipped state: every manifest decodes through Traccar. Not an error, and not a listener.
    await within(listener.start(5027, []), 5000, 'a listener with nothing to bind');
    expect(listener.boundPorts()).toEqual([]);
  });

  it('rejects at once when the port is already taken, and leaves nothing listening', async () => {
    const blocker = createServer();
    const blocked = await new Promise<boolean>((resolve) => {
      blocker.once('error', () => resolve(false));
      blocker.listen(5027, '0.0.0.0', () => resolve(true));
    });
    if (!blocked) {
      blocker.close();
      return;
    }
    try {
      const port = (blocker.address() as AddressInfo).port;
      const listener = new TcpListener(handler);
      const started = Date.now();
      await expect(within(listener.start(port, DIRECT), 5000, 'listener on a taken port')).rejects.toThrow(/EADDRINUSE/);
      expect(Date.now() - started).toBeLessThan(4000);
      // The failed listener closed its own socket: the blocker is still the only holder.
      expect(listener.boundPorts()).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });

  it('settles listenOnce on success and rejects on a taken port', async () => {
    const first: Server = createServer();
    await within(listenOnce(first, 0, '127.0.0.1'), 5000, 'listenOnce on a free port');
    const port = (first.address() as AddressInfo).port;
    const second = createServer();
    await expect(within(listenOnce(second, port, '127.0.0.1'), 5000, 'listenOnce on a taken port')).rejects.toThrow(
      /EADDRINUSE/,
    );
    await new Promise<void>((resolve) => first.close(() => resolve()));
  });
});

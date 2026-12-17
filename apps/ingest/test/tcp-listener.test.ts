import { AddressInfo, Server, createServer } from 'node:net';
import { TcpListener, listenOnce } from '../src/tcp/tcp-listener.service';
import { FrameHandler } from '../src/processing/frame-handler.service';

// The listener only hands the handler to a connection; nothing here opens one.
const handler = {} as FrameHandler;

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
    await within(Promise.all([a.start(0), b.start(0)]), 5000, 'two ephemeral listeners');
    const ports = [...a.boundPorts(), ...b.boundPorts()];
    expect(ports).toHaveLength(2);
    expect(ports.every((p) => p > 0)).toBe(true);
    expect(new Set(ports).size).toBe(2);
    a.onApplicationShutdown();
    b.onApplicationShutdown();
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
    await within(listener.start(0), 5000, 'ephemeral listener');
    const stillFree = await new Promise<boolean>((resolve) => {
      const check = createServer();
      check.once('error', () => resolve(false));
      check.listen(5027, '127.0.0.1', () => check.close(() => resolve(true)));
    });
    expect(stillFree).toBe(true);
    listener.onApplicationShutdown();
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
    const port = (blocker.address() as AddressInfo).port;
    const listener = new TcpListener(handler);
    const started = Date.now();
    await expect(within(listener.start(port), 5000, 'listener on a taken port')).rejects.toThrow(/EADDRINUSE/);
    expect(Date.now() - started).toBeLessThan(4000);
    // The failed listener closed its own socket: the blocker is still the only holder.
    expect(listener.boundPorts()).toEqual([]);
    await new Promise<void>((resolve) => blocker.close(() => resolve()));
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

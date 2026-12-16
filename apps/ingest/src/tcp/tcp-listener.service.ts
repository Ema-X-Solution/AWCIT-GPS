import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Server, createServer } from 'node:net';
import { DeviceAdapter } from '@awcit/core';
import { buildAdapterPorts } from '../adapters/adapter-registry';
import { forwardConfig } from '../forward/forward.config';
import { ingestConfig } from '../config/ingest.config';
import { FrameHandler } from '../processing/frame-handler.service';
import { Connection } from './connection';
import { IpLimiter } from './ip-limiter';

/**
 * Binds one server and settles when it is listening, or rejects when it cannot.
 *
 * A port that cannot be bound used to leave this promise pending forever: `server.listen` reports the
 * failure as an `'error'` event, nobody listened for it, and the startup hung with a socket that was
 * never closed. A pending promise is the worst shape of this failure - the process looks alive, the
 * device endpoint does not exist, and nothing in the log says so.
 */
export function listenOnce(server: Server, port: number, host: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onError = (err: Error): void => {
      server.removeListener('listening', onListening);
      // A failed bind can still leave the handle open in some Node versions; closing is idempotent.
      server.close();
      reject(err);
    };
    const onListening = (): void => {
      server.removeListener('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

@Injectable()
export class TcpListener implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(TcpListener.name);
  private readonly servers: Server[] = [];
  private readonly limiter = new IpLimiter(ingestConfig.maxConnectionsPerIp, ingestConfig.maxConnections);

  constructor(private readonly handler: FrameHandler) {}

  async onModuleInit(): Promise<void> {
    await this.start(ingestConfig.port);
  }

  /**
   * Opens the listeners the manifests require for this port.
   *
   * Public so a test can drive it with the port it chose, instead of having to set an environment
   * variable before the module is imported.
   */
  async start(port: number): Promise<void> {
    if (forwardConfig().maintenance) {
      // A maintenance process must never take a port the running service owns.
      this.log.log('Device listener off: this is a maintenance process');
      return;
    }
    const targets = buildAdapterPorts(port);
    try {
      for (const target of targets) {
        const server = this.serverFor(target.adapter);
        // Half-open: a device may hang up right after sending, and the frames it already sent are
        // still stored and answered before the server closes its side.
        await listenOnce(server, target.port, ingestConfig.host);
        this.servers.push(server);
        const bound = (server.address() as { port?: number } | null)?.port ?? target.port;
        this.log.log(`${target.adapter.protocol} (${target.protocol}) listening on TCP ${ingestConfig.host}:${bound}`);
      }
    } catch (err) {
      // A listener that cannot bind is a startup failure. Half a device endpoint is worse than none:
      // devices on the port that did open would report while the rest of the fleet silently could not.
      this.closeAll();
      throw err;
    }
  }

  private serverFor(adapter: DeviceAdapter): Server {
    return createServer({ allowHalfOpen: true }, (socket) => {
      const ip = socket.remoteAddress ?? 'unknown';
      if (!this.limiter.tryAcquire(ip)) {
        socket.destroy();
        return;
      }
      socket.on('close', () => this.limiter.release(ip));
      new Connection(socket, adapter, this.handler, ingestConfig.idleTimeoutMs);
    });
  }

  private closeAll(): void {
    for (const server of this.servers.splice(0)) server.close();
  }

  onApplicationShutdown(): void {
    this.closeAll();
  }

  /** For tests: the port the first server actually bound. */
  boundPort(): number {
    const addr = this.servers[0]?.address();
    return typeof addr === 'object' && addr ? addr.port : 0;
  }

  /** For tests: every port this listener actually bound. */
  boundPorts(): number[] {
    return this.servers.map((s) => {
      const addr = s.address();
      return typeof addr === 'object' && addr ? addr.port : 0;
    });
  }
}

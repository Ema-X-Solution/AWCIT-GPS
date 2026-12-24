import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Server, Socket, createServer } from 'node:net';
import { DeviceAdapter } from '@awcit/core';
import { ProtocolManifest, protocolManifests } from '@awcit/protocols';
import { portsFrom } from '../adapters/adapter-registry';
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
  /** The connections currently open, so a shutdown can end them rather than wait for the devices. */
  private readonly sockets = new Set<Socket>();
  private readonly limiter = new IpLimiter(ingestConfig.maxConnectionsPerIp, ingestConfig.maxConnections);

  constructor(private readonly handler: FrameHandler) {}

  async onModuleInit(): Promise<void> {
    await this.start(ingestConfig.port);
  }

  /**
   * Opens the listeners the manifests require for this port.
   *
   * Public so a test can drive it with the port it chose, instead of having to set an environment
   * variable before the module is imported - and with the manifests it names, because a suite that
   * exercises the direct path needs a protocol we decode even when this build carries none (every
   * protocol of ours is decoded by Traccar since 2026-12-22; the direct decoder stays as the rollback
   * path and is still tested).
   */
  async start(port: number, manifests: ProtocolManifest[] = protocolManifests()): Promise<void> {
    if (forwardConfig().maintenance) {
      // A maintenance process must never take a port the running service owns.
      this.log.log('Device listener off: this is a maintenance process');
      return;
    }
    const targets = portsFrom(manifests, port);
    if (targets.length === 0) {
      // Not an error: this deployment has no protocol we decode ourselves. Saying so once at startup
      // is what tells an operator reading the log that 5027 is Traccar's now, not a dead port.
      this.log.log('No device listener: no protocol in this build is decoded by us (all are Traccar gateway protocols)');
      return;
    }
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
      // Every accepted socket is held until it closes, so a shutdown can end the connections a
      // device left open instead of waiting for the device to hang up.
      this.sockets.add(socket);
      socket.on('close', () => {
        this.sockets.delete(socket);
        this.limiter.release(ip);
      });
      new Connection(socket, adapter, this.handler, ingestConfig.idleTimeoutMs);
    });
  }

  /**
   * Ends every listener and every connection on it. A server's own `close()` only stops accepting:
   * it waits for the sockets already open, and a device that logged in and stayed quiet keeps its
   * socket until the idle timeout. Destroying them first is what makes the close finish, at shutdown
   * and in a test process that has to exit.
   */
  private closeAll(): void {
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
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

import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { createServer, Server } from 'node:net';
import { buildAdapterPorts } from '../adapters/adapter-registry';
import { ingestConfig } from '../config/ingest.config';
import { FrameHandler } from '../processing/frame-handler.service';
import { Connection } from './connection';
import { IpLimiter } from './ip-limiter';

@Injectable()
export class TcpListener implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(TcpListener.name);
  private readonly servers: Server[] = [];
  private readonly limiter = new IpLimiter(ingestConfig.maxConnectionsPerIp, ingestConfig.maxConnections);

  constructor(private readonly handler: FrameHandler) {}

  async onModuleInit(): Promise<void> {
    for (const [port, adapter] of buildAdapterPorts(ingestConfig.port, ingestConfig.gt06Port)) {
      // Half-open: a device may hang up right after sending, and the frames it already sent are
      // still stored and answered before the server closes its side.
      const server = createServer({ allowHalfOpen: true }, (socket) => {
        const ip = socket.remoteAddress ?? 'unknown';
        if (!this.limiter.tryAcquire(ip)) { socket.destroy(); return; }
        socket.on('close', () => this.limiter.release(ip));
        new Connection(socket, adapter, this.handler, ingestConfig.idleTimeoutMs);
      });
      await new Promise<void>((resolve) => server.listen(port, ingestConfig.host, resolve));
      this.servers.push(server);
      this.log.log(`${adapter.protocol} listening on TCP ${ingestConfig.host}:${port}`);
    }
  }

  onApplicationShutdown(): void {
    for (const s of this.servers) s.close();
  }

  /** For tests: the port the first server actually bound. */
  boundPort(): number {
    const addr = this.servers[0]?.address();
    return typeof addr === 'object' && addr ? addr.port : 0;
  }
}

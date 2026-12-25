import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Client } from 'pg';
import { EventEmitter } from 'node:events';
import { apiConfig } from '../config/api.config';

export const CHANNELS = ['vehicle_updated', 'alert_created', 'device_updated', 'command_reply'] as const;

/** Listens to Postgres NOTIFY from the ingest service and re-emits as events. Reconnects on loss. */
@Injectable()
export class PgListener extends EventEmitter implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(PgListener.name);
  private client?: Client;
  private stopped = false;
  private timer?: NodeJS.Timeout;

  async onModuleInit(): Promise<void> { await this.connect(); }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.client?.end().catch(() => undefined);
  }

  private async connect(): Promise<void> {
    const client = new Client({ connectionString: apiConfig.databaseUrl });
    this.client = client;
    try {
      client.on('notification', (m) => { if (this.client === client) this.emit(m.channel, m.payload); });
      client.on('error', () => this.retry(client));
      client.on('end', () => this.retry(client));
      await client.connect();
      for (const c of CHANNELS) await client.query(`LISTEN ${c}`);
    } catch (err) {
      this.log.error(`LISTEN failed: ${(err as Error).message}`);
      this.retry(client);
    }
  }

  /**
   * One lost connection reports itself several times (`error`, `end`, and the failed query). Only the
   * first report about the current client counts; answering each one opened a listener per report, and
   * their number multiplied on every outage.
   */
  private retry(lost: Client): void {
    if (this.client !== lost) return;
    this.client = undefined;
    // `end` can reject on a socket that is already gone, and nothing is waiting for it.
    void lost.end().catch(() => undefined);
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.connect(), 3000);
  }
}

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

  async onModuleInit(): Promise<void> { await this.connect(); }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    await this.client?.end().catch(() => undefined);
  }

  private async connect(): Promise<void> {
    try {
      const client = new Client({ connectionString: apiConfig.databaseUrl });
      client.on('notification', (m) => this.emit(m.channel, m.payload));
      client.on('error', () => this.retry());
      client.on('end', () => this.retry());
      await client.connect();
      for (const c of CHANNELS) await client.query(`LISTEN ${c}`);
      this.client = client;
    } catch (err) {
      this.log.error(`LISTEN failed: ${(err as Error).message}`);
      this.retry();
    }
  }

  private retry(): void {
    if (this.stopped) return;
    this.client = undefined;
    setTimeout(() => void this.connect(), 3000);
  }
}

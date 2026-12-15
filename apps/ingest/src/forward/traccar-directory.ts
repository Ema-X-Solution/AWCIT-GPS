import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Pool } from 'pg';
import { forwardConfig, ForwardConfig } from './forward.config';

/**
 * Reads Traccar's own device table directly.
 *
 * The REST device list answers 400 on 6.18.1 with a service-account token (integer overflow in its
 * query builder), so the API cannot tell us which Traccar id belongs to an IMEI. Its database can:
 * `tc_devices` is keyed by `uniqueid`, which is the IMEI.
 *
 * Read-only, and only ever for the mapping. Traccar's positions stay Traccar's business; our own
 * tables stay the source of truth for everything the client sees.
 *
 * An unreadable table is not an answer. `findIds` throws when the connection is missing or the query
 * fails, because an empty map would be indistinguishable from "Traccar holds none of these", and that
 * is exactly the reading that turns a broken directory into blind creates in another system.
 */
@Injectable()
export class TraccarDirectory implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(TraccarDirectory.name);
  private readonly config: ForwardConfig = forwardConfig();
  private pool?: Pool;

  onModuleInit(): void {
    if (!this.config.traccarDbUrl) {
      this.log.log(
        'Device directory off: TRACCAR_DB_URL is not set. Linking will not create devices without it, ' +
          'because the table is what says whether Traccar already holds a device.',
      );
      return;
    }
    this.pool = new Pool({ connectionString: this.config.traccarDbUrl, max: 2, application_name: 'awcit-device-linker' });
    // A read-only pool: this must never be able to write to Traccar's tables by accident.
    this.pool.on('connect', (client) => {
      client.query('SET default_transaction_read_only = on').catch(() => undefined);
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool?.end();
  }

  get enabled(): boolean {
    return this.pool !== undefined;
  }

  /**
   * Traccar's id for each IMEI it knows, for the IMEIs asked about.
   *
   * Throws when the table cannot be read. The caller must treat that as "unknown", never as "absent".
   */
  async findIds(imeis: string[]): Promise<Map<string, number>> {
    const found = new Map<string, number>();
    if (imeis.length === 0) return found;
    if (!this.pool) {
      throw new Error('TRACCAR_DB_URL is not set, so Traccar\'s device table cannot be read');
    }
    const result = await this.pool.query<{ id: number; uniqueid: string }>(
      'SELECT id, uniqueid FROM tc_devices WHERE uniqueid = ANY($1::text[])',
      [imeis],
    );
    for (const row of result.rows) found.set(row.uniqueid, Number(row.id));
    return found;
  }
}

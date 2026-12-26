import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PgListener } from '../realtime/pg-listener.service';
import { PushService } from './push.service';

/**
 * Alerts are the one event wired to notifications, and this is the wire.
 *
 * It hangs off the same Postgres notification the sockets do, so the ingest that raised the alert
 * does not know or care that a push exists: it writes the row and announces it, and whoever is
 * listening decides what that means. One event type only - rules and the other channels keep their
 * current behaviour until they are asked for.
 *
 * Unconfigured, this registers nothing at all: no listener, no query per alert, no log line.
 */
@Injectable()
export class PushAlertsListener implements OnModuleInit {
  private readonly log = new Logger(PushAlertsListener.name);

  constructor(
    private readonly listener: PgListener,
    private readonly push: PushService,
  ) {}

  onModuleInit(): void {
    if (!this.push.enabled) return;
    this.listener.on('alert_created', (id: string) => {
      // A handler's rejection has no caller to catch it, and would end the process.
      void this.push.sendAlert(id).catch((error: unknown) => this.log.warn(`alert push failed: ${(error as Error).name}`));
    });
  }
}

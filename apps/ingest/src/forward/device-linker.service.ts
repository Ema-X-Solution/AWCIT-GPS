import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { DeviceRepo } from '../persistence/device-repo.service';
import { forwardConfig, ForwardConfig } from './forward.config';
import { TraccarClient } from './traccar-client';

export interface LinkSummary {
  /** Devices that had no Traccar id when the run started. */
  unlinked: number;
  /** Ids learned this run. */
  linked: number;
  /** Devices Traccar already had, so no id could be learned from the create. */
  alreadyKnown: number;
  /** Devices whose create failed and will be retried. */
  failed: number;
}

/** How many devices one run links. A big import should not become one huge burst. */
const BATCH = 100;

/**
 * Gives every device a Traccar id at registration time, before it ever reports.
 *
 * Without this, a device commissioned while our API was down has no id, and the replay job - which
 * asks Traccar for positions per device id - cannot see it at all: its first positions would sit in
 * Traccar's buffer unrecoverable until the device happened to report again after the API came back.
 *
 * The run is idempotent: Traccar answers 400 for an IMEI it already holds, which creates no second
 * device, and the id for that case comes from the forward path when the device first reports.
 */
@Injectable()
export class DeviceLinker implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(DeviceLinker.name);
  private readonly config: ForwardConfig = forwardConfig();
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly devices: DeviceRepo,
    private readonly client: TraccarClient,
  ) {}

  onModuleInit(): void {
    if (!this.config.replay.enabled) {
      this.log.log('Device linking off: TRACCAR_TOKEN is not set');
      return;
    }
    // Right away, then on a cadence: a device registered a moment ago must be linkable before its
    // first position arrives, not a minute later.
    setTimeout(() => this.schedule(), 3_000).unref();
    this.timer = setInterval(() => this.schedule(), this.config.linkIntervalMs);
    this.timer.unref();
    this.log.log(`Device linking every ${this.config.linkIntervalMs / 1000}s`);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private schedule(): void {
    this.run().catch((err: Error) => this.log.error(`Device linking failed: ${err.message}`));
  }

  async run(): Promise<LinkSummary> {
    const summary: LinkSummary = { unlinked: 0, linked: 0, alreadyKnown: 0, failed: 0 };
    if (!this.config.replay.enabled || this.running) return summary;
    this.running = true;
    try {
      const pending = await this.devices.listUnlinked(BATCH);
      summary.unlinked = pending.length;
      for (const device of pending) {
        try {
          const id = await this.client.createDevice(device.imei, device.name);
          if (id === null) {
            // Traccar already has this IMEI. The forward path fills the id in when it reports.
            summary.alreadyKnown++;
            continue;
          }
          await this.devices.rememberTraccarId(
            { id: device.id, imei: device.imei, vehicleId: null, enabled: true },
            id,
          );
          summary.linked++;
        } catch (err) {
          summary.failed++;
          this.log.warn(`Could not link ${device.imei}: ${(err as Error).message}`);
        }
      }
      if (summary.linked || summary.failed) {
        this.log.log(`Linked ${summary.linked} device(s) to Traccar, ${summary.alreadyKnown} already known, ${summary.failed} failed`);
      }
      return summary;
    } finally {
      this.running = false;
    }
  }
}

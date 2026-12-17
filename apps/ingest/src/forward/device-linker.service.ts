import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { DeviceRepo } from '../persistence/device-repo.service';
import { ProtocolStatus } from '../persistence/protocol-status.service';
import { forwardConfig, ForwardConfig } from './forward.config';
import { TraccarClient } from './traccar-client';
import { TraccarDirectory } from './traccar-directory';
import { CapacityBand, capacityBand, capacityMessage } from './capacity';

export interface LinkSummary {
  /** Devices that had no Traccar id when the run started (one batch at most). */
  unlinked: number;
  /** Devices left for a later run because their protocol is not active. Not a failure, not a link. */
  deferred: number;
  /** The whole queue: every enabled device still without a Traccar id. */
  remaining: number;
  /** Devices this run actually tried. */
  attempted: number;
  /** Which devices this run tried, so a caller can count distinct devices across passes. */
  attemptedIds: string[];
  /** Devices that now have one. */
  linked: number;
  /** Ids read straight from Traccar's device table, without creating anything. */
  foundInDirectory: number;
  /** Ids learned from a create Traccar accepted. */
  created: number;
  /** Traccar held the IMEI but its table could not be read, so no id could be learned this run. */
  mappingUnresolved: number;
  /** Devices whose create failed and will be retried. */
  failed: number;
  /**
   * Devices left alone because Traccar's device table could not be read at all.
   *
   * A subset of `failed`: without the table there is no way to tell a device Traccar already holds
   * from one it does not, so nothing is created and the whole batch is retried on the next run.
   */
  directoryUnavailable: number;
  /**
   * Devices whose binding was refused: another writer got there first, or the row no longer matched
   * the state the decision was made from. Counted apart from `linked`, so the counters and the rows
   * agree.
   */
  refused: number;
}

/** How many devices one run links. A big import should not become one huge burst. */
const BATCH = 100;

/**
 * Gives every device a Traccar id, and keeps it there, before the device ever reports.
 *
 * Without this, a device commissioned while our API was down has no id, and the replay job - which
 * asks Traccar for positions per device id - cannot see it at all: its positions sit in Traccar's
 * buffer unrecoverable until the device happens to report again after the API comes back. A fleet
 * that never reports again would therefore never be recovered, which is the case this exists for.
 *
 * So the id is resolved from Traccar's own table, not from a new position:
 *   1. read `tc_devices` by IMEI (read-only, no API call);
 *   2. if it is absent, create the device through the API;
 *   3. if the create says Traccar already holds that IMEI, read the table again for the id.
 * Step 3 is the branch that used to give up and wait for a report. It no longer does.
 *
 * The run is idempotent: an IMEI Traccar already holds creates no second device, and storing the
 * same id twice is a no-op.
 */
@Injectable()
export class DeviceLinker implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(DeviceLinker.name);
  /** The band reported last, so a warning is written when a line is crossed, not on every pass. */
  private lastCapacityBand: CapacityBand | null = null;
  private readonly config: ForwardConfig = forwardConfig();
  private firstRun?: NodeJS.Timeout;
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly devices: DeviceRepo,
    private readonly client: TraccarClient,
    private readonly directory: TraccarDirectory,
    private readonly protocols: ProtocolStatus,
  ) {}

  onModuleInit(): void {
    if (!this.config.linking.enabled) {
      this.log.log('Device linking off: LINKING_ENABLED is not 1');
      return;
    }
    if (!this.config.replay.token) {
      this.log.log('Device linking off: TRACCAR_TOKEN is not set');
      return;
    }
    if (this.config.maintenance) {
      this.log.log('Device linking scheduled runs off: this is a maintenance process');
      return;
    }
    // Right away, then on a cadence: a device registered a moment ago must be linkable before its
    // first position arrives, not a minute later.
    this.firstRun = setTimeout(() => this.schedule(), 3_000).unref();
    this.timer = setInterval(() => this.schedule(), this.config.linkIntervalMs);
    this.timer.unref();
    this.log.log(`Device linking every ${this.config.linkIntervalMs / 1000}s`);
  }

  onApplicationShutdown(): void {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.timer) clearInterval(this.timer);
  }

  private schedule(): void {
    this.run().catch((err: Error) => this.log.error(`Device linking failed: ${err.message}`));
  }

  async run(): Promise<LinkSummary> {
    const summary: LinkSummary = {
      unlinked: 0,
      deferred: 0,
      remaining: 0,
      attempted: 0,
      attemptedIds: [],
      linked: 0,
      refused: 0,
      foundInDirectory: 0,
      created: 0,
      mappingUnresolved: 0,
      failed: 0,
      directoryUnavailable: 0,
    };
    if (!this.config.linking.enabled || this.running) return summary;
    this.running = true;
    try {
      const pending = await this.devices.listUnlinked(BATCH);
      summary.unlinked = pending.length;
      summary.attempted = pending.length;
      summary.attemptedIds = pending.map((d) => d.id);
      // The batch size says nothing about how much is left behind it.
      summary.remaining = await this.devices.countUnlinked();
      const attempted: string[] = [];
      if (pending.length === 0) return summary;

      // One table read for the whole batch. A device Traccar already knows needs no create at all,
      // and a table that cannot be read says nothing about which devices exist: it is not an empty
      // list of devices. Without it the run creates nothing and retries, because a blind create is a
      // write to another system made on a guess.
      let known: Map<string, number>;
      try {
        known = await this.directory.findIds(pending.map((d) => d.imei));
      } catch (err) {
        const reason = (err as Error).message;
        summary.failed = pending.length;
        summary.directoryUnavailable = pending.length;
        this.log.warn(
          `Device linking left ${pending.length} device(s) alone: Traccar's device table could not be read (${reason}); ` +
            'nothing was created and the batch is retried on the next run',
        );
        await this.devices.markLinkAttempts(pending.map((d) => d.id));
        return summary;
      }

      for (const device of pending) {
        // The row as it was read: the binding write is conditional on exactly this state.
        const target = {
          id: device.id,
          imei: device.imei,
          vehicleId: null,
          enabled: true,
          route: 'gateway',
          protocol: device.protocol,
          traccarDeviceId: device.traccarDeviceId ?? null,
          traccarUniqueId: device.traccarUniqueId ?? null,
        };
        attempted.push(device.id);
        // Re-checked here, immediately before the write to Traccar: the batch was read a moment ago
        // and an operator may have switched the protocol off since. Creating the device in Traccar
        // for a suspended protocol is exactly the write this switch exists to prevent, and it is not
        // undoable by a later "switch it back on".
        const permission = await this.protocols.isActive(device.protocol, { fresh: true });
        if (!permission.active) {
          summary.deferred++;
          this.log.log(
            `Device linking left ${device.imei} alone: protocol "${device.protocol}" is not active` +
              (permission.reason ? ` (${permission.reason})` : ''),
          );
          continue;
        }
        const fromDirectory = known.get(device.imei);
        if (fromDirectory !== undefined) {
          // The directory answered for this identifier, so the id and the identifier are a checked
          // pair: both are written together rather than the id alone.
          // The write can be refused: another writer may have bound this device first, or bound it
          // to a different id. A refusal is not a link, so it is counted as one.
          if ((await this.devices.rememberTraccarId(target, fromDirectory, device.imei)) === 'ok') {
            summary.linked++;
            summary.foundInDirectory++;
          } else {
            summary.refused++;
          }
          continue;
        }
        try {
          const created = await this.client.createDevice(device.imei, device.name);
          if (created !== null) {
            if ((await this.devices.rememberTraccarId(target, created, device.imei)) === 'ok') {
              summary.linked++;
              summary.created++;
            } else {
              summary.refused++;
            }
            continue;
          }
          // Traccar refused the create because it already holds this IMEI. That is exactly the
          // device whose id we need, so read its table for the row the API would not hand over.
          const found = await this.directory.findIds([device.imei]);
          const id = found.get(device.imei);
          if (id === undefined) {
            summary.mappingUnresolved++;
            this.log.warn(
              `Traccar refused ${device.imei} as a duplicate but its device table has no row for it; ` +
                'the create and the table disagree and nothing was written',
            );
            continue;
          }
          if ((await this.devices.rememberTraccarId(target, id, device.imei)) === 'ok') {
            summary.linked++;
            summary.foundInDirectory++;
          } else {
            summary.refused++;
          }
        } catch (err) {
          summary.failed++;
          // The client reports the class of the failure (auth, permission, device-limit, invalid,
          // unknown) and never the response body: a Traccar error page carries its own SQL.
          this.log.warn(`Could not link ${device.imei}: ${(err as Error).message}`);
        }
      }
      // Every attempt is stamped, success or not: that is what rotates a failing device to the back
      // of the queue instead of letting it starve the devices behind it.
      await this.devices.markLinkAttempts(attempted);
      if (summary.linked || summary.failed || summary.mappingUnresolved) {
        this.log.log(
          `Linked ${summary.linked} of ${summary.unlinked} unlinked device(s): ` +
            `${summary.foundInDirectory} from Traccar's table, ${summary.created} created; ` +
            `${summary.mappingUnresolved} unresolved, ${summary.failed} failed`,
        );
      }
      return summary;
    } finally {
      this.running = false;
      await this.reportCapacity();
    }
  }

  /**
   * Say where the account stands against its device allowance, once per band.
   *
   * The allowance is what turns a working installation into a silently broken one: our API accepts a
   * device, Traccar refuses it, and the operator sees a success. Warning at 80% and 90% is the only
   * point where the fix is a decision rather than an incident. When the count cannot be read the band
   * is `unknown` and nothing is claimed - on a Traccar build whose device list answers 400 this stays
   * quiet rather than guessing.
   */
  private async reportCapacity(): Promise<void> {
    const limit = this.config.traccarDeviceLimit;
    if (limit <= 0) return;
    let used: number;
    try {
      used = (await this.client.devices()).size;
    } catch (err) {
      if (this.lastCapacityBand !== 'unknown') {
        this.lastCapacityBand = 'unknown';
        this.log.warn(`Device allowance ${limit}: the device count could not be read (${(err as Error).message})`);
      }
      return;
    }
    const band = capacityBand(used, limit);
    if (band === this.lastCapacityBand) return;
    this.lastCapacityBand = band;
    const message = capacityMessage(used, limit, band);
    if (!message) return;
    if (band === 'full') this.log.error(message);
    else this.log.warn(message);
  }
}

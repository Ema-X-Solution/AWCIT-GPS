import { Injectable, Logger } from '@nestjs/common';
import { ParsedFrame } from '@awcit/core';
import { DeviceRepo, KnownDevice } from '../persistence/device-repo.service';
import { Notifier } from '../persistence/notifier.service';
import { PositionWriter } from '../persistence/position-writer.service';
import { VehicleProcessor } from './vehicle-processor.service';
import { RawPackets } from '../persistence/raw-packet.service';
import { VehicleState } from '../persistence/vehicle-state.service';
import { sanitizeRecords } from './record-guard';
import { routeAllows, routeEnforcementEnabled } from '../forward/routing';

export interface HandlerResult {
  /** Bytes to send back to the device, if any. */
  reply?: Buffer;
  close?: boolean;
  device?: KnownDevice;
}

@Injectable()
export class FrameHandler {
  private readonly log = new Logger(FrameHandler.name);

  constructor(
    private readonly devices: DeviceRepo,
    private readonly writer: PositionWriter,
    private readonly state: VehicleState,
    private readonly notifier: Notifier,
    private readonly raw: RawPackets,
    private readonly processor: VehicleProcessor,
  ) {}

  async handle(frame: ParsedFrame, device: KnownDevice | undefined, imei: string | null): Promise<HandlerResult> {
    switch (frame.kind) {
      case 'login': {
        const known = await this.devices.findByImei(frame.imei);
        if (!known) {
          this.log.warn(`Rejected unregistered IMEI ${frame.imei}`);
          return { reply: frame.ack(false), close: true };
        }
        if (!known.enabled) {
          this.log.warn(`Rejected disabled IMEI ${frame.imei}`);
          return { reply: frame.ack(false), close: true };
        }
        if (routeEnforcementEnabled() && !routeAllows(known.route, 'direct')) {
          // A gateway device is Traccar's to decode. Accepting it here too would give one device two
          // decoders, and the two would disagree about the same fix.
          this.log.warn(`Rejected ${frame.imei} on the direct listener: its route is ${known.route}`);
          return { reply: frame.ack(false), close: true };
        }
        return { reply: frame.ack(true), device: known };
      }
      case 'records': {
        if (!device || !imei) return { close: true };
        // Re-read the device on every packet: switching it off in the dashboard has to stop its data
        // immediately, even while the TCP session the device opened is still up.
        const fresh = await this.devices.findByImei(imei);
        if (!fresh) {
          this.log.warn(`Closed a session for an IMEI that is no longer registered: ${imei}`);
          return { close: true };
        }
        if (!fresh.enabled) {
          this.log.warn(`Closed a session for a disabled device: ${imei}`);
          return { close: true };
        }
        if (routeEnforcementEnabled() && !routeAllows(fresh.route, 'direct')) {
          // Re-read every packet, like `enabled`: a device reclassified as gateway while its socket
          // is still open must stop being decoded here at once.
          this.log.warn(`Closed a session for ${imei}: its route is ${fresh.route}, not direct`);
          return { close: true };
        }
        try {
          // The raw packet is kept for diagnostics whatever the records turn out to be.
          await this.raw.store(imei, frame.rawHex);
          const { kept, dropped } = sanitizeRecords(frame.records);
          if (dropped > 0) this.log.warn(`Dropped ${dropped} record(s) outside the allowed time or position range from ${imei}`);
          // Nothing usable left: ack so the device drops its buffer instead of resending the same junk.
          if (kept.length === 0) return { reply: frame.ack() };
          await this.writer.save(fresh, kept);
          // A live socket delivered this: the device is connected, and a valid fix among the records is
          // what completes its activation.
          await this.devices.touch(fresh.id, { validFix: kept.some((r) => r.gpsValid) });
          const latest = await this.state.update(fresh.vehicleId, kept);
          if (latest && fresh.vehicleId) await this.notifier.vehicleUpdated(fresh.vehicleId);
          // Trip and alert rules must never block the ack: data is already safe in the database.
          if (fresh.vehicleId) {
            await this.processor.process(fresh.vehicleId, kept).catch((e: Error) => this.log.error(`Rules failed: ${e.message}`));
          }
          // Ack only after everything is stored. No ack means the device resends.
          return { reply: frame.ack() };
        } catch (err) {
          this.log.error(`Save failed, not acknowledging: ${(err as Error).message}`);
          return {};
        }
      }
      case 'invalid':
        this.log.warn(`Invalid frame: ${frame.reason}`);
        return frame.fatal ? { close: true } : {};
    }
  }
}

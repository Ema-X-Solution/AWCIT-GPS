import { Injectable, Logger } from '@nestjs/common';
import { ParsedFrame } from '@awcit/core';
import { DeviceRepo, KnownDevice } from '../persistence/device-repo.service';
import { Notifier } from '../persistence/notifier.service';
import { PositionWriter } from '../persistence/position-writer.service';
import { VehicleProcessor } from './vehicle-processor.service';
import { RawPackets } from '../persistence/raw-packet.service';
import { VehicleState } from '../persistence/vehicle-state.service';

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
        return { reply: frame.ack(true), device: known };
      }
      case 'records': {
        if (!device) return { close: true };
        try {
          await this.raw.store(imei, frame.rawHex);
          await this.writer.save(device, frame.records);
          await this.devices.touch(device.id);
          const latest = await this.state.update(device.vehicleId, frame.records);
          if (latest && device.vehicleId) await this.notifier.vehicleUpdated(device.vehicleId);
          // Trip and alert rules must never block the ack: data is already safe in the database.
          if (device.vehicleId) {
            await this.processor.process(device.vehicleId, frame.records).catch((e: Error) => this.log.error(`Rules failed: ${e.message}`));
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

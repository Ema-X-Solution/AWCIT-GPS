import { Injectable, Logger } from '@nestjs/common';
import { ParsedFrame } from '@awcit/core';
import { DeviceRepo, KnownDevice } from '../persistence/device-repo.service';
import { Notifier } from '../persistence/notifier.service';
import { PositionWriter } from '../persistence/position-writer.service';
import { VehicleProcessor } from './vehicle-processor.service';
import { RawPackets } from '../persistence/raw-packet.service';
import { VehicleState } from '../persistence/vehicle-state.service';
import { sanitizeRecords, futureTimeRejections } from './record-guard';
import { routeAllows, routeEnforcementEnabled } from '../forward/routing';
import { ProtocolStatus } from '../persistence/protocol-status.service';
import { deviceAuthMode, directIpAllowed } from '../forward/device-auth';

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
    private readonly protocols: ProtocolStatus,
  ) {}

  async handle(frame: ParsedFrame, device: KnownDevice | undefined, imei: string | null, remoteAddress?: string): Promise<HandlerResult> {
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
        // The direct login frame carries only the IMEI - the protocol has no credential field - so
        // under REQUIRE_DEVICE_AUTH=1 the source address is the only thing that can be checked:
        // logins are refused unless the address is in DEVICE_AUTH_DIRECT_IP_ALLOWLIST (a private
        // APN/VPN egress, typically). Audit mode logs and lets the session in.
        if (deviceAuthMode() !== 'off' && !directIpAllowed(remoteAddress)) {
          if (deviceAuthMode() === 'enforce') {
            this.log.warn(`Rejected direct login for ${frame.imei} from ${remoteAddress ?? 'unknown'}: not in DEVICE_AUTH_DIRECT_IP_ALLOWLIST`);
            return { reply: frame.ack(false), close: true };
          }
          this.log.warn(`Device auth audit: direct login for ${frame.imei} from ${remoteAddress ?? 'unknown'} would be refused (not allowlisted)`);
        }
        if (routeEnforcementEnabled() && !routeAllows(known.route, 'direct')) {
          // A gateway device is Traccar's to decode. Accepting it here too would give one device two
          // decoders, and the two would disagree about the same fix.
          this.log.warn(`Rejected ${frame.imei} on the direct listener: its route is ${known.route}`);
          return { reply: frame.ack(false), close: true };
        }
        // The operator's switch, read fresh at login: a protocol that is switched off does not accept
        // new sessions, and the device is told so rather than left to retry against a silent socket.
        const permission = await this.protocols.isActive(known.protocol, { fresh: true });
        if (!permission.active) {
          this.log.warn(`Rejected ${frame.imei}: protocol "${known.protocol}" is suspended${permission.reason ? ` (${permission.reason})` : ''}`);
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
        // Read fresh on every packet: the cache would let a suspended protocol keep storing records
        // for up to its TTL, and "switched off" has to mean the next packet, not the next second.
        // The cost is one primary-key read per packet next to the write that packet already causes.
        const permission = await this.protocols.isActive(fresh.protocol, { fresh: true });
        if (!permission.active) {
          // Re-read on every packet, like `enabled`: a protocol switched off while a device is
          // connected has to stop taking data at once, and the device keeps its own buffer.
          this.log.warn(`Closed a session for ${imei}: protocol "${fresh.protocol}" is suspended`);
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
          // The refusal leaves no row behind, so the device's own clock being ahead is written down
          // here or nowhere. Best effort on purpose: a packet that is otherwise fine must still be
          // stored and acked when this one statement fails.
          if (futureTimeRejections(frame.records) > 0) {
            await this.devices.markFutureRejected(fresh.id).catch((e: Error) =>
              this.log.warn(`Could not record a future-time rejection for ${imei}: ${e.message}`),
            );
          }
          // Nothing usable left: ack so the device drops its buffer instead of resending the same junk.
          if (kept.length === 0) return { reply: frame.ack() };
          await this.writer.save(fresh, kept);
          // A live socket delivered this: the device is connected, and a valid fix among the records is
          // what completes its activation.
          await this.devices.touch(fresh.id, { validFix: kept.some((r) => r.gpsValid) });
          // Phase A: with the outbox on, the state, the announce and the rules belong to the worker -
          // they are written with the positions in the same transaction. Running them here as well did
          // the same work twice for every direct device, which is the duplicate this phase exists to
          // remove. The ack below is unaffected: the positions are committed before it is sent either
          // way, which is the guarantee the device cares about.
          if (process.env.OUTBOX_ENABLED !== '1') {
            const latest = await this.state.update(fresh.vehicleId, kept);
            if (latest && fresh.vehicleId) await this.notifier.vehicleUpdated(fresh.vehicleId);
            // Trip and alert rules must never block the ack: data is already safe in the database.
            if (fresh.vehicleId) {
              await this.processor.process(fresh.vehicleId, kept).catch((e: Error) => this.log.error(`Rules failed: ${e.message}`));
            }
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

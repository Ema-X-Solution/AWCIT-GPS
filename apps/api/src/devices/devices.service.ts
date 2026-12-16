import { BadRequestException, Injectable } from '@nestjs/common';
import {
  identifierProblem,
  normalizeDeviceIdentifier,
} from '@awcit/core';
import { protocolForRegistration, resolveModel } from '@awcit/protocols';
import { ApnSecretMissingError, encryptApnPassword } from './apn-secret';
import { PublishedModelRow, resolveTypedModel } from './device-catalog.logic';
import { mapPrismaError } from '../common/prisma-errors';
import { PrismaService } from '../common/prisma.service';
import { CreateDeviceDto, SimApnDto, UpdateDeviceDto } from './devices.dto';

/** The SIM and APN columns a request carries, with the password encrypted before it can be stored. */
function simFields(dto: SimApnDto) {
  const fields: Record<string, unknown> = {};
  for (const key of ['simNumber', 'simIccid', 'simCarrier', 'simCountry', 'apn', 'apnUsername'] as const) {
    if (dto[key] !== undefined) fields[key] = dto[key];
  }
  if (dto.apnPassword !== undefined) {
    if (dto.apnPassword === null || dto.apnPassword === '') {
      // Clearing the password is a plain write: there is nothing to encrypt.
      fields.apnPasswordCipher = null;
    } else {
      try {
        fields.apnPasswordCipher = encryptApnPassword(dto.apnPassword);
      } catch (error) {
        // A deployment with no key refuses the password instead of storing it in the clear. The rest
        // of the registration still goes through, which is what "optional" has to mean.
        if (error instanceof ApnSecretMissingError) throw new BadRequestException(error.message);
        throw error;
      }
    }
  }
  return fields;
}

/**
 * A device as any route may return it: the APN password ciphertext never leaves the service.
 *
 * The row carries the encrypted password so the device can be configured; returning it would put a
 * credential in a browser payload, a log line and a screenshot. The caller gets `hasApnPassword`
 * instead, which is all a screen needs to show that one is set.
 */
function publicDevice<T extends { apnPasswordCipher?: string | null }>(device: T) {
  const { apnPasswordCipher, ...rest } = device;
  return { ...rest, hasApnPassword: Boolean(apnPasswordCipher) };
}

@Injectable()
export class DevicesService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    const devices = await this.prisma.device.findMany({
      orderBy: { createdAt: 'desc' },
      include: { vehicle: { select: { id: true, name: true } } },
    });
    return devices.map(publicDevice);
  }

  /**
   * Registers a device and the identifier it answers to, in one transaction.
   *
   * The route is not the caller's to choose: it follows from the protocol, through the registry, so a
   * GT06 is created as a gateway device and a Teltonika as a direct one. The identifier row is what
   * the ingest looks a device up by, so a device without one could never report; writing both here
   * means there is no window where a device exists and cannot be found.
   *
   * The protocol has to be one we accept, not merely one the catalog knows. Traccar decodes 269
   * protocols and the catalog lists all of them, but a protocol we have never switched on has no
   * published port and no agreed route, so a device registered against it would be a row that never
   * reports and nobody would find out until the customer called. Refusing it here is the only place
   * the refusal is cheap.
   */
  async create(dto: CreateDeviceDto) {
    const value = dto.imei.trim();
    const problem = identifierProblem(value);
    if (problem) throw new BadRequestException(`identifier ${problem}`);

    const protocol = dto.protocol ?? 'teltonika';
    const registration = protocolForRegistration(protocol);
    if (!registration.ok) {
      // Two different answers, because they need two different actions: a typo, or a protocol that
      // exists in the catalog and has not been switched on.
      throw new BadRequestException(
        registration.reason === 'unknown'
          ? `unknown protocol "${protocol}"`
          : `protocol "${protocol}" is catalogued but not enabled, so a device of it could never report`,
      );
    }
    const entry = registration.entry;
    const route = entry.defaultRoute;
    const type = entry.identifierType;
    const normalized = normalizeDeviceIdentifier(type, value);
    // The activation screen sends the catalog row the operator picked, so the model is a reference
    // rather than a string that happens to look like one. It is checked against the protocol here:
    // a row from another protocol is a device registered against the wrong decoder, and a published
    // name that belongs to two protocols must arrive as one of them, never as "the model".
    const picked = dto.modelId ? await this.catalogRowFor(protocol, dto.modelId) : null;
    // A picked row names the model: the published name is the one the catalog will show again.
    const model = picked ? picked.displayName : dto.model;
    const modelId = picked?.id ?? (await this.modelIdFor(protocol, dto.model));

    // Built before the transaction so a missing key refuses the password before anything is written.
    const sim = simFields(dto);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const device = await tx.device.create({
          data: { imei: value, model, modelId, protocol, route, vehicleId: dto.vehicleId, ...sim },
        });
        await tx.deviceIdentifier.create({
          data: { deviceId: device.id, type, value, normalized, isPrimary: true },
        });
        return publicDevice(device);
      });
    } catch (error) {
      mapPrismaError(error, { unique: 'Identifier already registered' });
    }
  }

  async update(id: string, dto: UpdateDeviceDto) {
    // The SIM block travels with the device; the password is the one field that needs work first.
    const { apnPassword, ...rest } = dto;
    const data: Record<string, unknown> = { ...rest, ...simFields(dto) };
    if (dto.model !== undefined) {
      // The protocol of a device never changes here, so a model that belongs to another protocol is
      // a device registered against the wrong decoder. It is refused, not stored and hoped about.
      const device = await this.prisma.device.findUnique({ where: { id }, select: { protocol: true } });
      if (!device) throw new BadRequestException('device not found');
      data.modelId = await this.modelIdFor(device.protocol, dto.model);
    }
    const updated = await this.prisma.device.update({ where: { id }, data });
    if (dto.vehicleId !== undefined) {
      // Keep history rows pointing at the vehicle the device is on now.
      await this.prisma.$executeRaw`UPDATE positions SET vehicle_id = ${dto.vehicleId}::uuid WHERE device_id = ${id}::uuid AND vehicle_id IS NULL`;
    }
    return publicDevice(updated);
  }

  async remove(id: string) { return this.prisma.device.delete({ where: { id } }); }

  /**
   * The facts an activation waits for, each with the clock it belongs to.
   *
   * Three times are easy to confuse and expensive to conflate:
   *
   *   - the **device's own time** (`ts`, the fix time): what the tracker says happened, which after a
   *     replay can be ten days old;
   *   - the **receive time** (`received_at`): when the record reached us, which is the only honest
   *     answer to "did the device connect?";
   *   - the **registration time** (`devices.created_at`): when the operator finished the form, which
   *     is what the waiting states are measured from, so closing the screen does not restart them.
   *
   * A replayed position with a ten-day-old fix time and a receive time of a minute ago is a device
   * that connected a minute ago carrying an old fix - not a live device from ten days ago, and not a
   * device that never connected.
   */
  async firstContact(id: string) {
    const device = await this.prisma.device.findUnique({
      where: { id },
      select: { id: true, createdAt: true, lastSeenAt: true },
    });
    if (!device) throw new BadRequestException('device not found');

    const [firstRecord, lastRecord, firstFix] = await Promise.all([
      this.prisma.position.findFirst({ where: { deviceId: id }, orderBy: { receivedAt: 'asc' }, select: { receivedAt: true, ts: true } }),
      this.prisma.position.findFirst({ where: { deviceId: id }, orderBy: { receivedAt: 'desc' }, select: { receivedAt: true } }),
      this.prisma.position.findFirst({
        where: { deviceId: id, gpsValid: true },
        orderBy: { receivedAt: 'asc' },
        select: { receivedAt: true, ts: true, lat: true, lon: true },
      }),
    ]);

    const now = Date.now();
    return {
      deviceId: id,
      registeredAt: device.createdAt,
      lastSeenAt: device.lastSeenAt,
      /** When the first record of any kind reached us. Null means the device never connected. */
      firstReceivedAt: firstRecord?.receivedAt ?? null,
      /** When the most recent record reached us, which is what "connected now" means. */
      lastReceivedAt: lastRecord?.receivedAt ?? null,
      /** The first valid fix: the device's own time, and when that fix reached us. */
      firstFixAt: firstFix?.ts ?? null,
      firstFixReceivedAt: firstFix?.receivedAt ?? null,
      firstFix: firstFix ? { lat: firstFix.lat, lon: firstFix.lon } : null,
      /** Seconds between registration and the first record: the number the waiting states use. */
      secondsSinceRegistration: Math.round((now - device.createdAt.getTime()) / 1000),
    };
  }

  /**
   * The catalog row the activation screen picked, checked against the protocol it is being registered
   * under.
   *
   * Two refusals, both of them mistakes nobody could see afterwards: a row that does not exist, and a
   * row published under a different protocol. The published list gives one name to more than one
   * protocol (Concox GT02 is both a gt02 and a gt06 device), so the protocol always arrives from the
   * screen as a separate choice and is compared here rather than assumed.
   */
  private async catalogRowFor(protocol: string, modelId: string) {
    const row = await this.prisma.deviceModelCatalog.findUnique({
      where: { id: modelId },
      select: { id: true, protocolId: true, displayName: true },
    });
    if (!row) throw new BadRequestException('model not found in the device catalog');
    if (row.protocolId !== protocol) {
      throw new BadRequestException(
        row.protocolId
          ? `model "${row.displayName}" is published as a ${row.protocolId} device, not a ${protocol} one`
          : `model "${row.displayName}" names no protocol, so a device of it cannot be registered`,
      );
    }
    return row;
  }

  /**
   * The catalog row for a model the operator typed, or null when the catalog does not know it.
   *
   * The catalog knows a few models per family, not every variant ever shipped, so an unrecognised
   * string is stored as typed and the device still works. A model the catalog knows under a
   * *different* protocol is refused: that is the one case where the typo and the wrong protocol are
   * the same mistake, and it is invisible afterwards.
   */
  private async modelIdFor(protocol: string, model?: string): Promise<string | null> {
    if (!model?.trim()) return null;
    // The registry first: it is compiled in, it always knows the models written down per protocol, and
    // a check that depends on a table being populated is a check that silently stops working on a
    // database where the import has not run.
    const known = resolveModel(protocol, model);
    if (known.status === 'belongs-to-another-protocol') {
      throw new BadRequestException(`model "${model}" is a ${known.protocol} model, not a ${protocol} one`);
    }
    if (known.status === 'known') {
      const row = await this.prisma.deviceModelCatalog.findUnique({
        where: {
          protocolId_manufacturer_model: {
            protocolId: protocol,
            manufacturer: known.model.manufacturer,
            model: known.model.model,
          },
        },
      });
      return row?.id ?? null;
    }
    // Then the published catalog, which knows the names the device list prints with their brand on.
    const rows = await this.publishedModels();
    const resolution = resolveTypedModel(protocol, model, rows);
    if (resolution.status === 'other-protocol') {
      throw new BadRequestException(`model "${model}" is a ${resolution.protocolId} model, not a ${protocol} one`);
    }
    if (resolution.status === 'ambiguous') {
      throw new BadRequestException(
        `model "${model}" is published under ${resolution.protocols.join(' and ')}: register it with the catalog row you mean`,
      );
    }
    return resolution.status === 'known' ? resolution.id : null;
  }

  /**
   * The published catalog, read once and kept for a minute.
   *
   * Resolution happens on every device write, and the list is 2 192 rows that change only when the
   * import runs; a request-per-row read would be a query per keystroke of a form that has no reason to
   * touch the database. A minute is short enough that an import shows up while the operator is still
   * on the screen.
   */
  private publishedCache: { rows: PublishedModelRow[]; at: number } | null = null;

  private async publishedModels(): Promise<PublishedModelRow[]> {
    const now = Date.now();
    if (this.publishedCache && now - this.publishedCache.at < 60_000) return this.publishedCache.rows;
    const rows = await this.prisma.deviceModelCatalog.findMany({
      select: { id: true, protocolId: true, displayName: true, model: true, manufacturer: true },
    });
    this.publishedCache = { rows, at: now };
    return rows;
  }
}

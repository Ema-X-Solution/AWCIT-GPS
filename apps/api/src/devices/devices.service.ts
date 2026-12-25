import { BadRequestException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@awcit/db';
import {
  identifierProblem,
  normalizeDeviceIdentifier,
} from '@awcit/core';
import { protocolForRegistration, resolveModel } from '@awcit/protocols';
import { ApnSecretMissingError, encryptApnPassword } from './apn-secret';
import { PublishedModelRow, resolveTypedModel } from './device-catalog.logic';
import { mapPrismaError } from '../common/prisma-errors';
import { PrismaService } from '../common/prisma.service';
import { ProtocolStatusReader } from './protocol-status.service';
import { ActivateVehicleDto, CreateDeviceDto, SimApnDto, UpdateDeviceDto } from './devices.dto';
import { Actor, assertVehicleAccess, vehicleScope } from '../common/vehicle-scope';
import { ListDevicesQuery } from './devices.query';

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
  constructor(
    private readonly prisma: PrismaService,
    private readonly protocolStatus: ProtocolStatusReader,
  ) {}

  /**
   * The devices a caller asks for, bounded and scoped.
   *
   * `scope` is the account's vehicles: `null` for an admin, who sees the whole fleet, and a list for
   * everyone else, who sees the devices of the vehicles shared with them. A device that is registered
   * before its vehicle exists has no vehicle, so it is nobody's but an admin's - which is also why the
   * scope is a condition on `vehicleId` rather than a filter applied after the read.
   *
   * A plain request keeps the array shape the devices page reads today, still capped; a request that
   * names a limit or an offset gets the envelope, because an array cannot carry a total.
   */
  async list(query: ListDevicesQuery = new ListDevicesQuery(), actor?: Actor) {
    // A vehicle the caller cannot see is a 404, the same answer the positions routes give: an empty
    // list would confirm the vehicle exists.
    if (query.vehicleId) await assertVehicleAccess(this.prisma, actor, query.vehicleId);
    const scope = await vehicleScope(this.prisma, actor);
    const where: Prisma.DeviceWhereInput = {};
    if (query.imei) where.imei = query.imei.trim();
    if (query.vehicleId) where.vehicleId = query.vehicleId;
    else if (scope !== null) where.vehicleId = { in: scope };
    const devices = await this.prisma.device.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: query.take,
      skip: query.skip,
      include: { vehicle: { select: { id: true, name: true } } },
    });
    const total = query.paged ? await this.prisma.device.count({ where }) : undefined;
    // Whether each device has ever sent a valid fix, in one query rather than one per device. The
    // devices table needs it to know which activations are still waiting for their first position.
    const ids = devices.map((d) => d.id);
    const withFix = ids.length
      ? await this.prisma.$queryRaw<{ device_id: string }[]>`
          SELECT DISTINCT device_id FROM positions
          WHERE gps_valid AND live_received_at IS NOT NULL AND device_id = ANY(${ids}::uuid[])`
      : [];
    const hasFix = new Set(withFix.map((row) => row.device_id));
    const rows = devices.map((device) => ({ ...publicDevice(device), hasValidFix: hasFix.has(device.id) }));
    if (!query.paged) return rows;
    return { rows, total: total ?? rows.length, limit: query.take, offset: query.skip };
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
  /**
   * Refuses a protocol an operator has switched off, reading the switch under a lock.
   *
   * `FOR SHARE` is the lock a suspension waits for: many registrations may hold it at once, and the
   * suspension's `FOR UPDATE` cannot pass until they commit. A missing row is a refusal too - the
   * deploy's projection writes these rows, so a protocol with no row is a protocol this deployment
   * cannot say anything about, and guessing "active" is how a switched-off protocol starts accepting
   * devices again.
   */
  private async assertProtocolActive(tx: Prisma.TransactionClient, protocolId: string): Promise<void> {
    const rows = await tx.$queryRaw<Array<{ operational_status: string; status_reason: string | null }>>`
      SELECT operational_status, status_reason FROM protocols WHERE id = ${protocolId} FOR SHARE`;
    const row = rows[0];
    if (!row) {
      throw new BadRequestException(
        `protocol "${protocolId}" has no operational record in this deployment, so no device of it can be registered`,
      );
    }
    if (row.operational_status !== 'active') {
      throw new BadRequestException(
        `protocol "${protocolId}" is suspended${row.status_reason ? ` (${row.status_reason})` : ''}: no device of it can be registered until it is switched on`,
      );
    }
  }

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
      // A registration is a handful of statements, but it is not a fast one under load: the lab
      // measured 7.4 s for this transaction while the pool was saturated, and Prisma's 5 s default
      // turned that into a 500 for a device that would have been created. `maxWait` says how long the
      // call may queue for a connection, and the timeout is the same one the position writer uses.
      return await this.prisma.$transaction(async (tx) => {
        // Technical support is not permission: the registry says this build can decode the protocol,
        // and the operator's switch says whether it may receive devices today. The switch is read
        // inside the transaction and under a lock, so a suspension that is being written right now
        // either lands before this registration (which is then refused) or waits for it - it can never
        // slip between the check and the insert. The cache is not consulted here: a stale "active"
        // would register a device on a protocol an operator has already switched off.
        await this.assertProtocolActive(tx, protocol);
        if (dto.vehicleId) await this.claimVehicle(tx, dto.vehicleId, null);
        const device = await tx.device.create({
          data: { imei: value, model, modelId, protocol, route, vehicleId: dto.vehicleId, ...sim },
        });
        await tx.deviceIdentifier.create({
          data: { deviceId: device.id, type, value, normalized, isPrimary: true },
        });
        return publicDevice(device);
      }, { timeout: 30_000, maxWait: 10_000 });
    } catch (error) {
      // The unique index on vehicle_id is the second line of defence behind the lock: if it fires, the
      // answer is still the one a person needs, not "identifier already registered".
      const target = (error as { meta?: { target?: string | string[] } })?.meta?.target;
      if ((error as { code?: string })?.code === 'P2002' && String(target).includes('vehicle_id')) {
        throw new BadRequestException('vehicle already has a device; a vehicle carries one device at a time');
      }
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
    // One transaction for all three writes. Taking the vehicle without moving the device in the same
    // transaction leaves a window where the vehicle looks free, and re-pointing history outside it
    // leaves a device on one vehicle with its positions on another if the write fails between them.
    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.vehicleId) await this.claimVehicle(tx, dto.vehicleId, id);
      const row = await tx.device.update({ where: { id }, data });
      if (dto.vehicleId !== undefined) {
        // Keep history rows pointing at the vehicle the device is on now.
        await tx.$executeRaw`UPDATE positions SET vehicle_id = ${dto.vehicleId}::uuid WHERE device_id = ${id}::uuid AND vehicle_id IS NULL`;
      }
      return row;
    // The same bounds as creation: a slow database must not turn a real update into a 500.
    }, { timeout: 30_000, maxWait: 10_000 });
    return publicDevice(updated);
  }

  /**
   * Activates a vehicle that has no device: registers the tracker, links it, and records the APN
   * preparation - all in one transaction, so there is no state where a device exists on a vehicle
   * without the rest of what the operator asked for.
   *
   * The activation panel has no IMEI field: the vehicle is the identity. So the identifier is read
   * from the vehicle record. The only identifier a vehicle carries today is `electron_unit_id` (the
   * unit Electron AVL knows the car by), which is empty on every row of this database - when it is
   * empty there is nothing to register, and the answer says so instead of inventing a value.
   */
  async activateVehicle(dto: ActivateVehicleDto, actor?: Actor) {
    await assertVehicleAccess(this.prisma, actor, dto.vehicleId);
    const vehicle = await this.prisma.vehicle.findUnique({
      where: { id: dto.vehicleId },
      select: { id: true, electronUnitId: true },
    });
    if (!vehicle) throw new NotFoundException('vehicle not found');

    const row = await this.prisma.deviceModelCatalog.findUnique({
      where: { id: dto.modelId },
      select: { id: true, displayName: true, protocolId: true },
    });
    if (!row) {
      throw new UnprocessableEntityException({ message: 'validation failed', errors: { modelId: true } });
    }
    if (!row.protocolId) {
      throw new UnprocessableEntityException({
        message: `model "${row.displayName}" names no protocol, so a device of it cannot be registered`,
        errors: { modelId: true },
      });
    }
    const registration = protocolForRegistration(row.protocolId);
    if (!registration.ok) {
      throw new BadRequestException(
        registration.reason === 'unknown'
          ? `unknown protocol "${row.protocolId}"`
          : `protocol "${row.protocolId}" is catalogued but not enabled, so a device of it could never report`,
      );
    }
    const entry = registration.entry;
    const protocol = row.protocolId;

    // The identifier the vehicle already carries. Nothing is generated: a made-up IMEI is a device
    // that never reports and nobody finds out until the customer calls.
    const value = (vehicle.electronUnitId ?? '').trim();
    if (!value) {
      throw new UnprocessableEntityException({
        message: 'this vehicle carries no identifier, so a device cannot be registered for it',
        errors: { imei: true },
      });
    }
    const problem = identifierProblem(value);
    if (problem) {
      throw new UnprocessableEntityException({ message: `identifier ${problem}`, errors: { imei: true } });
    }
    const normalized = normalizeDeviceIdentifier(entry.identifierType, value);
    const sim = simFields(dto);
    const prepared = Boolean(dto.configId?.trim() || dto.apn?.trim() || dto.apnUsername?.trim() || dto.apnPassword);

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.assertProtocolActive(tx, protocol);
        await this.claimVehicle(tx, dto.vehicleId, null);
        const device = await tx.device.create({
          data: {
            imei: value, model: row.displayName, modelId: row.id, protocol,
            route: entry.defaultRoute, vehicleId: dto.vehicleId, ...sim,
          },
        });
        await tx.deviceIdentifier.create({
          data: { deviceId: device.id, type: entry.identifierType, value, normalized, isPrimary: true },
        });
        // The preparation row is written only when the operator gave something to prepare with: a
        // device registered with no network data is a finished activation, not half of one.
        if (prepared) {
          await tx.deviceConfig.create({
            data: {
              deviceId: device.id,
              configId: dto.configId?.trim() || null,
              apnName: dto.apn?.trim() || null,
              apnUsername: dto.apnUsername?.trim() || null,
              apnPasswordCipher: (sim.apnPasswordCipher as string | null | undefined) ?? null,
              createdById: actor?.sub ?? null,
            },
          });
        }
        return publicDevice(device);
      }, { timeout: 30_000, maxWait: 10_000 });
    } catch (error) {
      const target = (error as { meta?: { target?: string | string[] } })?.meta?.target;
      if ((error as { code?: string })?.code === 'P2002' && String(target).includes('vehicle_id')) {
        throw new BadRequestException('vehicle already has a device; a vehicle carries one device at a time');
      }
      mapPrismaError(error, { unique: 'Identifier already registered' });
    }
  }

  /**
   * Takes the vehicle for this device, or refuses because another device already has it.
   *
   * The row is locked first (`FOR UPDATE`), so two requests that arrive together are serialised on the
   * vehicle itself: the second one waits, then sees the device the first wrote and is refused. A check
   * without the lock passes both, which is exactly how two devices end up interleaving one vehicle's
   * history. The unique index in migration 0038 is the second line of defence.
   *
   * Nothing is replaced automatically and no history is rewritten: moving a device to a vehicle that
   * already has one is a decision for a person, and this stage has no replacement flow to offer.
   */
  private async claimVehicle(tx: Prisma.TransactionClient | PrismaService, vehicleId: string, deviceId: string | null) {
    await tx.$queryRaw`SELECT id FROM vehicles WHERE id = ${vehicleId}::uuid FOR UPDATE`;
    const taken = await tx.device.findFirst({
      where: { vehicleId, ...(deviceId ? { id: { not: deviceId } } : {}) },
      select: { imei: true },
    });
    if (taken) {
      throw new BadRequestException(
        `vehicle already has device ${taken.imei}; a vehicle carries one device at a time - move or delete that device first`,
      );
    }
  }

  /**
   * Deletes the device and answers with nothing.
   *
   * Prisma returns the deleted row, and that row carries the APN password ciphertext. Returning it
   * would put the stored credential in a response body, a log line and a screenshot for no reason: a
   * delete has nothing to say beyond whether it worked.
   */
  async remove(id: string) {
    // A delete of a row that is already gone is a 404, not a 500: the caller asked about a device that
    // does not exist, and saying so is the only honest answer.
    await this.prisma.device.delete({ where: { id } }).catch((error: unknown) => mapPrismaError(error, { notFound: 'device not found' }));
  }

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

    const [firstLive, firstReplayed, lastLive, firstFix, liveFix, replayFix, unknownFix] = await Promise.all([
      // The origin is stored by the writer, not inferred from the times: a replayed position two
      // minutes old and a live device reporting now are identical in every column.
      this.prisma.$queryRaw<{ received_at: Date }[]>`
        SELECT live_received_at AS received_at FROM positions
        WHERE device_id = ${id}::uuid AND live_received_at IS NOT NULL
        ORDER BY live_received_at ASC LIMIT 1`,
      // A row whose receive time is older than its live confirmation was written by replay first, and
      // kept its original receive time when the device later confirmed it.
      this.prisma.$queryRaw<{ received_at: Date }[]>`
        SELECT received_at FROM positions
        WHERE device_id = ${id}::uuid
          AND (record_source = 'replay' OR received_at < live_received_at)
        ORDER BY received_at ASC LIMIT 1`,
      this.prisma.$queryRaw<{ received_at: Date }[]>`
        SELECT live_received_at AS received_at FROM positions
        WHERE device_id = ${id}::uuid AND live_received_at IS NOT NULL
        ORDER BY live_received_at DESC LIMIT 1`,
      this.prisma.position.findFirst({
        where: { deviceId: id, gpsValid: true },
        orderBy: { receivedAt: 'asc' },
        select: { receivedAt: true, ts: true, lat: true, lon: true },
      }),
      // The first fix a live connection delivered, in the order the connections happened - not in the
      // order the rows reached us. A row replay stored at 10:00 and the device confirmed at 12:00 has
      // one receive time and one live confirmation time, and only the second one answers "when did the
      // device report a fix". Ordering by `received_at` here answered 10:00.
      this.prisma.position.findFirst({
        where: { deviceId: id, gpsValid: true, liveReceivedAt: { not: null } },
        orderBy: { liveReceivedAt: 'asc' },
        select: { receivedAt: true, ts: true, lat: true, lon: true, liveReceivedAt: true },
      }),
      this.prisma.position.findFirst({
        where: { deviceId: id, gpsValid: true, recordSource: 'replay' },
        orderBy: { receivedAt: 'asc' },
        select: { receivedAt: true },
      }),
      this.prisma.position.findFirst({
        where: { deviceId: id, gpsValid: true, recordSource: 'unknown' },
        orderBy: { receivedAt: 'asc' },
        select: { receivedAt: true },
      }),
    ]);

    return {
      deviceId: id,
      registeredAt: device.createdAt,
      lastSeenAt: device.lastSeenAt,
      /** The first record a live connection wrote: the device was connected then. */
      firstLiveReceivedAt: firstLive[0]?.received_at ?? null,
      /** The first record replay wrote: the system recovered history, the device may never have called. */
      firstReplayedReceivedAt: firstReplayed[0]?.received_at ?? null,
      /** Any record at all, live or replayed, so the screen can say the system did receive something. */
      firstReceivedAt: firstLive[0]?.received_at ?? firstReplayed[0]?.received_at ?? null,
      /** The most recent live record: what "connected now" means. Replay never counts. */
      lastReceivedAt: lastLive[0]?.received_at ?? null,
      /** The first valid fix from a live connection: the device's own time, and when it reached us. */
      firstFixAt: liveFix?.ts ?? null,
      /** When that fix's live connection happened. Never the moment replay stored the row. */
      firstFixReceivedAt: liveFix?.liveReceivedAt ?? null,
      firstFix: liveFix ? { lat: liveFix.lat, lon: liveFix.lon } : null,
      /** Activation is complete when a live connection delivered a valid fix. */
      hasValidFix: Boolean(liveFix),
      /** A valid fix exists in the history, but only replay wrote it: the device itself has not reported. */
      hasHistoricalFixOnly: Boolean(replayFix) && !liveFix,
      /**
       * A valid fix exists, but its origin was never recorded - a row from before positions carried one.
       * That is not the same claim as replay: nobody knows where it came from, so the screen must not
       * say replay did it.
       */
      hasUnprovenFixOnly: Boolean(unknownFix) && !liveFix && !replayFix,
      /** Seconds between registration and now: the number the waiting states use. */
      secondsSinceRegistration: Math.round((Date.now() - device.createdAt.getTime()) / 1000),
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

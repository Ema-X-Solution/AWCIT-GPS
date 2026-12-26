import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { readPowerState } from '@awcit/core';
import { Prisma, Vehicle } from '@awcit/db';
import { apiConfig } from '../config/api.config';
import { PrismaService } from '../common/prisma.service';
import { platformDayKey } from '@awcit/core';
import { MOVING_SPEED_KMH, startOfDay, simExpired, vehicleStatus } from '../common/vehicle-status';
import { STATE_COLUMNS, StateOption, StateView, stateOption, statusLabel } from './status-options';
import { normalizeGroupName } from '../groups/groups.service';

/** What a duplicate identifier is told: which number, and that it already belongs to another car. */
export const IMEI_TAKEN = 'رقم الـIMEI مستخدم بالفعل على عربية أخرى';
/** Why a vehicle cannot be deleted: the row that still points at it, named. */
export const VEHICLE_HAS_DEVICE = 'لا يمكن حذف العربية لوجود جهاز مرتبط بها — افصل الجهاز أولًا.';
export const VEHICLE_HAS_TASKS = 'لا يمكن حذف العربية لوجود مهام مرتبطة بها — احذف المهام أو انقلها أولًا.';
export const VEHICLE_HAS_DRIVER = 'لا يمكن حذف العربية لأنها العربية الحالية لأحد السائقين — غيّر عربية السائق أولًا.';
import { buildVehicleOrder, buildVehicleWhere } from './vehicles.filter';
import { QueryContext, countRowsSql, exportRowsSql, tableRowsSql } from './vehicles.sql';
import { resolveColumns, toCsv } from './vehicles.csv';
import { ListVehiclesQuery, MAX_EXPORT_ROWS, VehicleExportQuery, VehicleTableQuery } from './vehicles.query';

/** A vehicle row with the group and devices the list needs, when the query asked for them. */
type VehicleRow = Vehicle & {
  group?: { id: string; name: string } | null;
  devices?: { imei: string; enabled: boolean; lastSeenAt: Date | null }[];
  drivers?: { driver: { id: string; name: string; rfid: string | null; phone: string | null; email: string | null } }[];
};

/** One row of the table SQL. */
interface TableRow {
  id: string; name: string; plate: string | null; type: string | null;
  speedLimitKmh: number | null; lat: number | null; lon: number | null; speedKmh: number | null;
  heading: number | null; ignition: boolean | null; lastPositionAt: Date | null; address: string | null;
  simExpiresAt: Date | null; simActivatedAt: Date | null; ownerName: string | null;
  registrationNo: string | null; vin: string | null; phone: string | null; notes: string | null;
  comment: string | null; createdAt: Date; groupId: string | null; groupName: string | null;
  batteryJson: unknown; lastAttributes: unknown; satellites: number | null; imei: string | null; model: string | null; protocol: string | null;
  lastSeenAt: Date | null; deviceEnabled: boolean; online: boolean; isExpired: boolean;
  active: boolean; status: string;
  status_rank: number; total?: string;
}


/** The io values the vehicle card shows, out of the vehicle's last attribute map. */
const CARD_IO = ['io_16', 'io_199', 'io_21', 'io_67', 'io_113', 'io_239'] as const;
function pickIo(attrs: unknown): Record<string, number | boolean | string> | null {
  if (!attrs || typeof attrs !== 'object') return null;
  const src = attrs as Record<string, unknown>;
  const out: Record<string, number | boolean | string> = {};
  for (const key of CARD_IO) {
    const v = src[key];
    if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') out[key] = v;
  }
  return Object.keys(out).length ? out : null;
}

/** The driver facts the vehicle's cards name: its name, and the three the driver column shows. */
const DRIVER_FIELDS = { id: true, name: true, rfid: true, phone: true, email: true } as const;

const RELATIONS_INCLUDE = {
  group: { select: { id: true, name: true } },
  devices: { select: { imei: true, enabled: true, lastSeenAt: true }, orderBy: { createdAt: 'asc' as const } },
  // The driver the cards name («السائق»). The drivers screen assigns cars many-to-many, but a card
  // has room for one name, so the vehicle carries the first assignment made, not the whole list.
  drivers: {
    select: { driver: { select: DRIVER_FIELDS } },
    orderBy: { createdAt: 'asc' as const },
    take: 1,
  },
};

/** The fields the map draws, for GET /vehicles?fields=live. */
const LIVE_FIELDS = ['id', 'name', 'plate', 'lat', 'lon', 'speedKmh', 'heading', 'ignition', 'status', 'lastPositionAt', 'groupId', 'driver'] as const;

@Injectable()
export class VehiclesService {
  constructor(private readonly prisma: PrismaService) {}

  private ctx(now: Date = new Date(), scope: string[] | null = null): QueryContext {
    return {
      scope,
      now,
      offlineCutoff: new Date(now.getTime() - apiConfig.offlineAfterSeconds * 1000),
      presenceCutoff: new Date(now.getTime() - apiConfig.presenceSeconds * 1000),
      today: startOfDay(now),
    };
  }

  /**
   * The filter popup's ten options, laid out the way the platform shows them: five rows
   * of two, each option carrying the code the "state" parameter takes.
   */
  states(): { rows: { right: StateView; left: StateView }[] } {
    return {
      rows: STATE_COLUMNS.map(([right, left]) => ({ right: this.stateView(right), left: this.stateView(left) })),
    };
  }

  private stateView(key: string): StateView {
    const option = stateOption(key) as StateOption;
    return { key: option.key, labelAr: option.labelAr, labelEn: option.labelEn, supported: option.supported };
  }

  /** Rejects the options we cannot answer, so nothing is silently filtered the wrong way. */
  private assertStates(states?: string[]): void {
    for (const key of states ?? []) {
      const option = stateOption(key);
      if (!option) throw new BadRequestException(`unknown state "${key}"`);
      if (!option.supported) {
        throw new BadRequestException(`state "${key}" (${option.labelAr}) is not supported yet: ${option.note}`);
      }
    }
  }

  private assertSeenRange(from?: number, to?: number): void {
    if (from !== undefined && to !== undefined && from > to) {
      throw new BadRequestException('seenFromSeconds must not be greater than seenToSeconds');
    }
  }

  private view(v: VehicleRow, ctx: QueryContext = this.ctx()) {
    const attrs = (v.lastAttributes ?? {}) as Record<string, unknown>;
    const devices = v.devices ?? [];
    const primary = devices[0] ?? null;
    const driver = v.drivers?.[0]?.driver ?? null;
    const deviceEnabled = devices.length ? devices.some((d) => d.enabled) : null;
    const lastSeenAt = devices.reduce<Date | null>(
      (latest, d) => (d.lastSeenAt && (!latest || d.lastSeenAt > latest) ? d.lastSeenAt : latest),
      null,
    );
    return {
      id: v.id, name: v.name, plate: v.plate, type: v.type, speedLimitKmh: v.speedLimitKmh,
      lat: v.lastLat, lon: v.lastLon, speedKmh: v.lastSpeedKmh, heading: v.lastHeading,
      ignition: v.ignition, lastPositionAt: v.lastPositionAt,
      batteryPct: typeof attrs.batteryLevelPct === 'number' ? attrs.batteryLevelPct : null,
      power: readPowerState(attrs as Record<string, number | boolean | string>),
      io: pickIo(attrs),
      address: v.lastAddress,
      // The three facts the platform sends as their own columns beside the badge.
      // Connected is the device's own last packet, not the age of its last position: a tracker that
      // went quiet is offline even while its last position is still inside the offline window. A
      // vehicle whose devices never reported has no presence to read, so its last position decides.
      online: devices.some((d) => d.lastSeenAt)
        ? !!lastSeenAt && lastSeenAt.getTime() >= ctx.presenceCutoff.getTime()
        : !!v.lastPositionAt && v.lastPositionAt.getTime() >= ctx.offlineCutoff.getTime(),
      engineStatus: v.ignition === true ? 'on' : v.ignition === false ? 'off' : null,
      isExpired: simExpired(v.simExpiresAt, ctx.now),
      active: deviceEnabled !== false,
      status: vehicleStatus(
        {
          lastPositionAt: v.lastPositionAt, lastSpeedKmh: v.lastSpeedKmh, ignition: v.ignition,
          deviceEnabled, simExpiresAt: v.simExpiresAt,
        },
        apiConfig.offlineAfterSeconds,
        ctx.now,
      ),
      // The driver the cards name, when the drivers screen assigned this car to one.
      driver: driver
        ? { id: driver.id, name: driver.name, rfid: driver.rfid, phone: driver.phone, email: driver.email }
        : null,
      // Group, device and SIM facts the list and the table columns show.
      groupId: v.groupId, groupName: v.group?.name ?? null,
      // The vehicle's own identifier is what the activation panel registers a device with; the IMEI
      // column prefers the device that actually reports, and falls back to the value the car carries.
      imei: primary?.imei ?? v.electronUnitId ?? null, electronUnitId: v.electronUnitId ?? null, deviceEnabled, simExpiresAt: v.simExpiresAt, lastSeenAt,
      // Dialog tabs, so the edit form opens on what is stored.
      phone: v.phone,
      installDate: v.installDate, simActivatedAt: v.simActivatedAt,
      registrationNo: v.registrationNo, vin: v.vin, ownerName: v.ownerName,
      notes: v.notes, comment: v.comment,
      iconType: v.iconType, iconColorMoving: v.iconColorMoving, iconColorStopped: v.iconColorStopped,
      iconColorOffline: v.iconColorOffline, iconColorEngine: v.iconColorEngine, iconColorBlocked: v.iconColorBlocked,
      gpsCheck: v.gpsCheck, detectMoveBy: v.detectMoveBy, detectSpeedBy: v.detectSpeedBy,
      minMoveSpeedKmh: v.minMoveSpeedKmh, fuelIncreaseThreshold: v.fuelIncreaseThreshold,
      fuelTheftThreshold: v.fuelTheftThreshold,
      trailColor: v.trailColor, trailLength: v.trailLength, trailDistanceKm: v.trailDistanceKm,
    };
  }

  /**
   * The live feed. Without page/pageSize it returns the plain array the map and the
   * floating list read today; with either one it returns { items, total, page, ... }.
   */
  /** The satellites of each vehicle's newest stored position, for the vehicles asked for. */

  /**
   * When each vehicle last went to a standstill, from its own stored positions.
   *
   * The moment is the first record after the last moving one, so it carries across midnight: a car
   * stopped at 21:40 and still stopped at 02:00 has been stopped since 21:40. A vehicle that has
   * never moved is stopped since its first record, and one with no records at all has no answer.
   */
  private async stoppedSinceByVehicle(ids: string[]): Promise<Record<string, Date | null>> {
    if (!ids.length) return {};
    const rows = await this.prisma.$queryRaw<{ vehicle_id: string; stopped_since: Date | null }[]>`
      WITH m AS (
        SELECT p.vehicle_id, max(p.ts) AS last_move
        FROM positions p
        WHERE p.vehicle_id = ANY(${ids}::uuid[]) AND p.speed_kmh > ${MOVING_SPEED_KMH}
        GROUP BY p.vehicle_id
      )
      SELECT v.id AS vehicle_id, (
        SELECT min(p.ts) FROM positions p
        WHERE p.vehicle_id = v.id AND p.ts > coalesce(m.last_move, '-infinity'::timestamptz)
      ) AS stopped_since
      FROM vehicles v LEFT JOIN m ON m.vehicle_id = v.id
      WHERE v.id = ANY(${ids}::uuid[])`;
    return Object.fromEntries(rows.map((r) => [r.vehicle_id, r.stopped_since]));
  }

  /**
   * The two facts the newest stored position carries that the vehicle row does not: how many
   * satellites the fix had, and how high it was. One query, for the one vehicle a card asks about.
   */
  private async positionFactsByVehicle(ids: string[]): Promise<Record<string, { satellites: number | null; altitude: number | null }>> {
    if (!ids.length) return {};
    const rows = await this.prisma.$queryRaw<{ vehicle_id: string; satellites: number | null; altitude: number | null }[]>`
      SELECT DISTINCT ON (p.vehicle_id) p.vehicle_id, p.satellites, p.altitude
      FROM positions p
      WHERE p.vehicle_id = ANY(${ids}::uuid[])
      ORDER BY p.vehicle_id, p.ts DESC`;
    return Object.fromEntries(rows.map((r) => [r.vehicle_id, { satellites: r.satellites, altitude: r.altitude }]));
  }

  async list(query: ListVehiclesQuery = {}, scope: string[] | null = null) {
    this.assertStates(query.state);
    this.assertSeenRange(query.seenFromSeconds, query.seenToSeconds);
    const ctx = this.ctx(new Date(), scope);
    const where = buildVehicleWhere(query, ctx);
    const orderBy = buildVehicleOrder(query.sort, query.dir);
    // The list carries no per-vehicle position lookups: a card asks for its own vehicle instead.
    const project = (v: VehicleRow) => {
      const row = this.view(v, ctx) as Record<string, unknown>;
      if (query.fields !== 'live') return row;
      return Object.fromEntries(LIVE_FIELDS.filter((f) => f in row).map((f) => [f, row[f]]));
    };

    if (query.page === undefined && query.pageSize === undefined) {
      const rows = await this.prisma.vehicle.findMany({ where, orderBy, include: RELATIONS_INCLUDE });
      return rows.map(project);
    }
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 50;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vehicle.findMany({ where, orderBy, include: RELATIONS_INCLUDE, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.vehicle.count({ where }),
    ]);
    return { items: rows.map(project), total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  /** One page of the table: filtered, sorted and counted in the same statement. */
  async table(query: VehicleTableQuery, scope: string[] | null = null) {
    this.assertStates(query.state);
    this.assertSeenRange(query.seenFromSeconds, query.seenToSeconds);
    const ctx = this.ctx(new Date(), scope);
    const rows = await this.prisma.$queryRaw<TableRow[]>(tableRowsSql(query, ctx));
    const total = rows.length
      ? Number(rows[0].total ?? rows.length)
      : ((await this.prisma.$queryRaw<{ total: number }[]>(countRowsSql(query, ctx)))[0]?.total ?? 0);
    return {
      rows: rows.map((row) => this.tableRow(row)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.ceil(total / query.pageSize),
      generatedAt: ctx.now.toISOString(),
    };
  }

  /** The same filter and sort as the table, every matching row, as CSV. */
  async exportCsv(query: VehicleExportQuery, scope: string[] | null = null) {
    this.assertStates(query.state);
    this.assertSeenRange(query.seenFromSeconds, query.seenToSeconds);
    const ctx = this.ctx(new Date(), scope);
    const rows = await this.prisma.$queryRaw<TableRow[]>(exportRowsSql(query, ctx));
    if (rows.length > MAX_EXPORT_ROWS) {
      throw new BadRequestException(
        `the filter matches more than ${MAX_EXPORT_ROWS} vehicles; narrow it and try again`,
      );
    }
    const columns = resolveColumns(query.columns);
    return {
      filename: `vehicles-${platformDayKey(ctx.now)}.csv`,
      body: toCsv(rows.map((row) => this.exportRow(row, query.lang)), columns, query.lang),
    };
  }

  private tableRow(r: TableRow) {
    return {
      id: r.id, name: r.name, plate: r.plate, groupId: r.groupId, groupName: r.groupName,
      status: r.status, online: r.online, speedKmh: r.speedKmh, ignition: r.ignition, imei: r.imei,
      engineStatus: r.ignition === true ? 'on' : r.ignition === false ? 'off' : null,
      isExpired: r.isExpired, active: r.active,
      deviceEnabled: r.deviceEnabled, lastSeenAt: r.lastSeenAt, lastPositionAt: r.lastPositionAt,
      simExpiresAt: r.simExpiresAt, batteryPct: batteryOf(r.batteryJson), address: r.address,
      // The card's sensor rows: the fix quality, the power source, and the io values it shows.
      satellites: r.satellites, power: readPowerState((r.lastAttributes ?? {}) as Record<string, number | boolean | string>),
      io: pickIo(r.lastAttributes),
    };
  }

  private exportRow(r: TableRow, lang: 'ar' | 'en') {
    return {
      ...this.tableRow(r),
      status: statusLabel(r.status, lang),
      type: r.type, speedLimitKmh: r.speedLimitKmh, simActivatedAt: r.simActivatedAt,
      ownerName: r.ownerName, registrationNo: r.registrationNo, vin: r.vin, phone: r.phone,
      notes: r.notes, comment: r.comment, createdAt: r.createdAt, model: r.model, protocol: r.protocol,
    };
  }

  async get(id: string, scope: string[] | null = null) {
    if (scope !== null && !scope.includes(id)) throw new NotFoundException();
    const v = await this.prisma.vehicle.findUnique({ where: { id }, include: RELATIONS_INCLUDE });
    if (!v) throw new NotFoundException();
    const facts = (await this.positionFactsByVehicle([v.id]))[v.id];
    const stoppedSince = await this.stoppedSinceByVehicle([v.id]);
    return {
      ...this.view(v), satellites: facts?.satellites ?? null, altitude: facts?.altitude ?? null,
      stoppedSince: stoppedSince[v.id] ?? null, attributes: v.lastAttributes,
    };
  }

  /**
   * The identifier a vehicle carries belongs to one vehicle.
   *
   * A duplicate is refused before the write and inside the same transaction as the write, under a
   * lock on the value: two saves arriving together would otherwise both read "free" and both write.
   * The check looks in the three places the same number can already live - the car's own column, the
   * device registered under it, and the identifier history a device keeps - because a number that is
   * already a tracker's cannot become a second car's. The tracker bound to the car being edited is that
   * car's own number, so it is left out: counting it refused every edit of an activated vehicle.
   */
  private async assertImeiFree(tx: Prisma.TransactionClient, raw: string | null | undefined, exceptVehicleId: string | null) {
    const value = (raw ?? '').trim();
    if (!value) return;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${value}))`;
    const taken = await tx.$queryRaw<{ source: string }[]>`
      SELECT 'vehicle' AS source FROM vehicles
        WHERE btrim(electron_unit_id) = ${value}
          AND (${exceptVehicleId}::uuid IS NULL OR id <> ${exceptVehicleId}::uuid)
      UNION ALL
      SELECT 'device' AS source FROM devices
        WHERE btrim(imei) = ${value}
          AND (${exceptVehicleId}::uuid IS NULL OR vehicle_id IS DISTINCT FROM ${exceptVehicleId}::uuid)
      UNION ALL
      SELECT 'identifier' AS source FROM device_identifiers i
        JOIN devices d ON d.id = i.device_id
        WHERE i.retired_at IS NULL AND btrim(i.normalized) = ${value}
          AND (${exceptVehicleId}::uuid IS NULL OR d.vehicle_id IS DISTINCT FROM ${exceptVehicleId}::uuid)
      LIMIT 1`;
    if (taken.length) throw new ConflictException(IMEI_TAKEN);
  }

  async create(data: { name: string; plate?: string; type?: string; speedLimitKmh?: number | null; electronUnitId?: string | null }) {
    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertImeiFree(tx, data.electronUnitId, null);
      return tx.vehicle.create({ data });
    });
    return this.view(created);
  }

  async update(id: string, input: object) {
    await this.get(id);
    const data = { ...(input as Record<string, unknown>) };
    // The dialog that is live today still sends the group as a name; keep it working.
    if (data.groupName !== undefined) {
      data.groupId = await this.groupIdByName(data.groupName as string | null);
      delete data.groupName;
    }
    // Date columns arrive as ISO strings (or '' to clear) and Prisma wants Date or null.
    for (const key of ['installDate', 'simActivatedAt', 'simExpiresAt']) {
      if (key in data) data[key] = data[key] ? new Date(String(data[key])) : null;
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      if ('electronUnitId' in data) await this.assertImeiFree(tx, data.electronUnitId as string | null, id);
      return tx.vehicle.update({ where: { id }, data: data as never, include: RELATIONS_INCLUDE });
    });
    return this.view(updated);
  }

  /** The group with this name, created when it is new; null for a blank name. */
  private async groupIdByName(raw: string | null): Promise<string | null> {
    const name = raw ? normalizeGroupName(raw) : '';
    if (!name) return null;
    const found = await this.prisma.vehicleGroup.findUnique({ where: { name } });
    if (found) return found.id;
    const created = await this.prisma.vehicleGroup.create({ data: { name } });
    return created.id;
  }

  /** Who may see this vehicle. An expired share is listed with its date, so it can be renewed. */
  async access(id: string) {
    await this.get(id);
    const rows = await this.prisma.vehicleAccess.findMany({
      where: { vehicleId: id },
      select: { userId: true, expiresAt: true, user: { select: { email: true, role: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => ({ userId: r.userId, email: r.user.email, role: r.user.role, expiresAt: r.expiresAt }));
  }

  /** Replaces the list: the accounts sent are the accounts that may see this vehicle. */
  async setAccess(id: string, userIds: string[], expiresAt?: string | null) {
    await this.get(id);
    const when = expiresAt ? new Date(expiresAt) : null;
    await this.prisma.$transaction([
      this.prisma.vehicleAccess.deleteMany({ where: { vehicleId: id, userId: { notIn: userIds } } }),
      ...userIds.map((userId) =>
        this.prisma.vehicleAccess.upsert({
          where: { vehicleId_userId: { vehicleId: id, userId } },
          create: { vehicleId: id, userId, expiresAt: when },
          update: { expiresAt: when },
        }),
      ),
    ]);
    return this.access(id);
  }

  /**
   * Deleting a car is refused while something still belongs to it, and the refusal says what.
   *
   * The database answers this with a foreign-key error, which the dashboard showed as a 500 - a
   * number that names nothing. The three rows that can hold a car are checked here instead, so the
   * operator reads which one to detach first. Trips, positions and shares go with the car by design.
   */
  async remove(id: string): Promise<void> {
    await this.get(id);
    const [device, tasks, drivers] = await Promise.all([
      this.prisma.device.findFirst({ where: { vehicleId: id }, select: { id: true } }),
      this.prisma.task.count({ where: { vehicleId: id } }),
      this.prisma.driver.count({ where: { currentVehicleId: id } }),
    ]);
    if (device) throw new ConflictException(VEHICLE_HAS_DEVICE);
    if (tasks > 0) throw new ConflictException(VEHICLE_HAS_TASKS);
    if (drivers > 0) throw new ConflictException(VEHICLE_HAS_DRIVER);
    await this.prisma.vehicle.delete({ where: { id } });
  }
}

/** last_attributes.batteryLevelPct arrives as parsed JSON; anything but a number is "unknown". */
function batteryOf(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}

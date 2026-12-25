import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, VehicleGroup } from '@awcit/db';
import { apiConfig } from '../config/api.config';
import { PrismaService } from '../common/prisma.service';
import { mapPrismaError } from '../common/prisma-errors';
import { startOfDay } from '../common/vehicle-status';
import { stateOption } from '../vehicles/status-options';
import { QueryContext, groupMatchCountsSql } from '../vehicles/vehicles.sql';
import { CreateVehicleGroupDto, UpdateVehicleGroupSettingsDto, VehicleGroupsQuery } from './groups.dto';
import { literalPattern } from '../common/validators';

/** A group row with its member ids, which is all the page and the dialogs need. */
type GroupRow = VehicleGroup & { vehicles: { id: string }[] };

const MEMBERS_INCLUDE = { vehicles: { select: { id: true } } };
const DUPLICATE = 'يوجد مجموعة بنفس الاسم';

/** Names are compared trimmed, with runs of spaces collapsed, and without case. */
export function normalizeGroupName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

@Injectable()
export class VehicleGroupsService {
  constructor(private readonly prisma: PrismaService) {}

  private view(g: GroupRow, visible: (ids: string[]) => string[] = (ids) => ids) {
    const memberIds = visible(g.vehicles.map((v) => v.id));
    return {
      id: g.id,
      name: g.name,
      memberCount: memberIds.length,
      memberIds,
      // «الجهة/الشركة» and the PB switch: the groups screen shows both, and the ingest reads the switch
      // from the database when it queues a position.
      entity: g.entity ?? null,
      electronEnabled: g.electronEnabled,
      updatedAt: g.updatedAt,
    };
  }

  private ctx(now: Date = new Date(), scope: string[] | null = null): QueryContext {
    return {
      scope,
      now,
      offlineCutoff: new Date(now.getTime() - apiConfig.offlineAfterSeconds * 1000),
      presenceCutoff: new Date(now.getTime() - apiConfig.presenceSeconds * 1000),
      today: startOfDay(now),
    };
  }

  async list(query: VehicleGroupsQuery = {}, scope: string[] | null = null) {
    const and: Prisma.VehicleGroupWhereInput[] = [];
    // A customer sees the groups that hold vehicles they may see, and only those members.
    const visible = (ids: string[]) => (scope === null ? ids : ids.filter((id) => scope.includes(id)));
    if (scope !== null) and.push({ vehicles: { some: { id: { in: scope } } } });
    const text = query.q?.trim();
    if (text) and.push({ name: { contains: text, mode: 'insensitive' } });
    // "with devices" in the platform: the groups that hold these vehicles.
    if (query.vehicleIds?.length) and.push({ vehicles: { some: { id: { in: query.vehicleIds } } } });
    if (query.hasMembers === 'with') and.push({ vehicles: { some: {} } });
    if (query.hasMembers === 'without') and.push({ vehicles: { none: {} } });

    // The map filters the list and the groups with the same call, so the counts follow it.
    const vehicleFilter = {
      state: query.state,
      seenFromSeconds: query.seenFromSeconds,
      seenToSeconds: query.seenToSeconds,
      online: query.online,
      offline: query.offline,
    };
    const filtered = !!query.state?.length
      || query.seenFromSeconds !== undefined
      || query.seenToSeconds !== undefined
      || query.online !== undefined
      || query.offline !== undefined;
    if (filtered) {
      for (const key of query.state ?? []) {
        if (!stateOption(key)) throw new BadRequestException(`unknown state "${key}"`);
      }
      const { seenFromSeconds: from, seenToSeconds: to } = query;
      if (from !== undefined && to !== undefined && from > to) {
        throw new BadRequestException('seenFromSeconds must not be greater than seenToSeconds');
      }
    }

    let rows = await this.prisma.vehicleGroup.findMany({
      where: and.length ? { AND: and } : {},
      orderBy: { name: 'asc' },
      include: MEMBERS_INCLUDE,
    });
    if (query.minVehicles !== undefined) rows = rows.filter((g) => g.vehicles.length >= query.minVehicles!);
    if (query.maxVehicles !== undefined) rows = rows.filter((g) => g.vehicles.length <= query.maxVehicles!);
    if (!filtered) return rows.map((g) => this.view(g, visible));

    const counts = await this.prisma.$queryRaw<{ groupId: string | null; count: number }[]>(
      groupMatchCountsSql(vehicleFilter, this.ctx(new Date(), scope)),
    );
    const byGroup = new Map(counts.map((c) => [c.groupId ?? 'none', Number(c.count)]));
    return rows
      .map((g) => ({ ...this.view(g, visible), matchedCount: byGroup.get(g.id) ?? 0 }))
      .filter((g) => g.matchedCount > 0);
  }

  async get(id: string) {
    const group = await this.prisma.vehicleGroup.findUnique({ where: { id }, include: MEMBERS_INCLUDE });
    if (!group) throw new NotFoundException('group not found');
    return this.view(group);
  }

  async create(input: CreateVehicleGroupDto) {
    const name = normalizeGroupName(input.name);
    await this.assertNameFree(name);
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const group = await tx.vehicleGroup.create({ data: { name } });
        await this.assign(tx, group.id, input.vehicleIds ?? []);
        return group.id;
      });
      return this.get(id);
    } catch (error) {
      throw mapPrismaError(error, { unique: DUPLICATE });
    }
  }

  async rename(id: string, name: string) {
    await this.get(id);
    const clean = normalizeGroupName(name);
    await this.assertNameFree(clean, id);
    try {
      await this.prisma.vehicleGroup.update({ where: { id }, data: { name: clean } });
    } catch (error) {
      throw mapPrismaError(error, { unique: DUPLICATE, notFound: 'group not found' });
    }
    return this.get(id);
  }

  /**
   * Saves the forwarding settings.
   *
   * Turning the switch off stops the queue growing from the next stored position: the ingest joins this
   * column when it writes a queue row, so it reads the new value immediately. Rows already queued are
   * left alone and still go out - they are positions the partner was already told about, and dropping
   * them mid-flight would leave a gap in their history that nothing would fill.
   */
  async updateSettings(id: string, input: UpdateVehicleGroupSettingsDto) {
    await this.get(id);
    const data: Prisma.VehicleGroupUpdateInput = {};
    if (input.entity !== undefined) {
      const entity = typeof input.entity === 'string' ? input.entity.trim() : '';
      data.entity = entity === '' ? null : entity;
    }
    if (input.electronEnabled !== undefined) data.electronEnabled = input.electronEnabled;
    if (Object.keys(data).length > 0) {
      await this.prisma.vehicleGroup.update({ where: { id }, data });
    }
    return this.get(id);
  }

  /** Replaces the membership: vehicles left out go back to "not in a group". */
  async setMembers(id: string, vehicleIds: string[]) {
    await this.get(id);
    try {
      await this.prisma.$transaction(async (tx) => {
        const ids = [...new Set(vehicleIds)];
        await tx.vehicle.updateMany({
          where: { groupId: id, ...(ids.length ? { id: { notIn: ids } } : {}) },
          data: { groupId: null },
        });
        await this.assign(tx, id, ids);
      });
    } catch (error) {
      throw mapPrismaError(error);
    }
    return this.get(id);
  }

  /** Deleting a group leaves its vehicles alone: they fall back to "not in a group". */
  async remove(id: string): Promise<void> {
    try {
      await this.prisma.vehicleGroup.delete({ where: { id } });
    } catch (error) {
      throw mapPrismaError(error, { notFound: 'group not found' });
    }
  }

  private async assign(tx: Prisma.TransactionClient, groupId: string, vehicleIds: string[]): Promise<void> {
    const ids = [...new Set(vehicleIds)];
    if (!ids.length) return;
    // A silent no-op on an unknown id would hide a client bug, so it is rejected instead.
    const found = await tx.vehicle.count({ where: { id: { in: ids } } });
    if (found !== ids.length) throw new BadRequestException('unknown vehicle id in vehicleIds');
    await tx.vehicle.updateMany({ where: { id: { in: ids } }, data: { groupId } });
  }

  private async assertNameFree(name: string, exceptId?: string): Promise<void> {
    const clash = await this.prisma.vehicleGroup.findFirst({
      where: { name: { equals: literalPattern(name), mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
    if (clash) throw new ConflictException(DUPLICATE);
  }
}

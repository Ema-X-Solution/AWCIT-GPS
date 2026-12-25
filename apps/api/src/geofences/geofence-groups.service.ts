import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { GeofenceGroup, Prisma } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { mapPrismaError } from '../common/prisma-errors';
import { normalizeGroupName } from '../groups/groups.service';
import { CreateGeofenceGroupDto, GeofenceGroupsQuery } from './geofence-groups.dto';
import { literalPattern } from '../common/validators';

/** A group row with its zone ids, which is all the page and the dialogs need. */
type GroupRow = GeofenceGroup & { geofences: { id: string }[] };

const ZONES_INCLUDE = { geofences: { select: { id: true } } };
const DUPLICATE = 'يوجد مجموعة بنفس الاسم';

/**
 * Zone groups (مجموعات الحدود الجغرافية), the same shape as the vehicle groups: a name that is
 * unique without case, and a membership the caller sends as the full list after the call.
 */
@Injectable()
export class GeofenceGroupsService {
  constructor(private readonly prisma: PrismaService) {}

  private view(g: GroupRow) {
    return {
      id: g.id,
      name: g.name,
      zoneCount: g.geofences.length,
      zoneIds: g.geofences.map((z) => z.id),
      updatedAt: g.updatedAt,
    };
  }

  async list(query: GeofenceGroupsQuery = {}, scope: string[] | null = null) {
    const mine = scope === null ? undefined : { vehicles: { some: { vehicleId: { in: scope } } } };
    const and: Prisma.GeofenceGroupWhereInput[] = [];
    const text = query.q?.trim();
    if (text) and.push({ name: { contains: text, mode: 'insensitive' } });
    if (query.hasZones === 'with') and.push({ geofences: { some: {} } });
    if (query.hasZones === 'without') and.push({ geofences: { none: {} } });
    if (mine) and.push({ geofences: { some: mine } });
    const rows = await this.prisma.geofenceGroup.findMany({
      where: and.length ? { AND: and } : {},
      orderBy: { name: 'asc' },
      include: { geofences: { ...(mine ? { where: mine } : {}), select: { id: true } } },
    });
    return rows.map((g) => this.view(g));
  }

  async get(id: string) {
    const group = await this.prisma.geofenceGroup.findUnique({ where: { id }, include: ZONES_INCLUDE });
    if (!group) throw new NotFoundException('group not found');
    return this.view(group);
  }

  async create(input: CreateGeofenceGroupDto) {
    const name = normalizeGroupName(input.name);
    await this.assertNameFree(name);
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const group = await tx.geofenceGroup.create({ data: { name } });
        await this.assign(tx, group.id, input.geofenceIds ?? []);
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
      await this.prisma.geofenceGroup.update({ where: { id }, data: { name: clean } });
    } catch (error) {
      throw mapPrismaError(error, { unique: DUPLICATE, notFound: 'group not found' });
    }
    return this.get(id);
  }

  /** Replaces the membership: zones left out go back to "not in a group". */
  async setZones(id: string, geofenceIds: string[]) {
    await this.get(id);
    try {
      await this.prisma.$transaction(async (tx) => {
        const ids = [...new Set(geofenceIds)];
        await tx.geofence.updateMany({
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

  /** Deleting a group leaves its zones on the map: they fall back to "not in a group". */
  async remove(id: string): Promise<void> {
    try {
      await this.prisma.geofenceGroup.delete({ where: { id } });
    } catch (error) {
      throw mapPrismaError(error, { notFound: 'group not found' });
    }
  }

  private async assign(tx: Prisma.TransactionClient, groupId: string, geofenceIds: string[]): Promise<void> {
    const ids = [...new Set(geofenceIds)];
    if (!ids.length) return;
    // A silent no-op on an unknown id would hide a client bug, so it is rejected instead.
    const found = await tx.geofence.count({ where: { id: { in: ids } } });
    if (found !== ids.length) throw new BadRequestException('unknown geofence id in geofenceIds');
    await tx.geofence.updateMany({ where: { id: { in: ids } }, data: { groupId } });
  }

  private async assertNameFree(name: string, exceptId?: string): Promise<void> {
    const clash = await this.prisma.geofenceGroup.findFirst({
      where: { name: { equals: literalPattern(name), mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
    if (clash) throw new ConflictException(DUPLICATE);
  }
}

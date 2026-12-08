import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, VehicleGroup } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { mapPrismaError } from '../common/prisma-errors';
import { CreateVehicleGroupDto, VehicleGroupsQuery } from './groups.dto';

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

  private view(g: GroupRow) {
    return {
      id: g.id,
      name: g.name,
      memberCount: g.vehicles.length,
      memberIds: g.vehicles.map((v) => v.id),
      updatedAt: g.updatedAt,
    };
  }

  async list(query: VehicleGroupsQuery = {}) {
    const and: Prisma.VehicleGroupWhereInput[] = [];
    const text = query.q?.trim();
    if (text) and.push({ name: { contains: text, mode: 'insensitive' } });
    // "with devices" in the platform: the groups that hold these vehicles.
    if (query.vehicleIds?.length) and.push({ vehicles: { some: { id: { in: query.vehicleIds } } } });
    if (query.hasMembers === 'with') and.push({ vehicles: { some: {} } });
    if (query.hasMembers === 'without') and.push({ vehicles: { none: {} } });
    const rows = await this.prisma.vehicleGroup.findMany({
      where: and.length ? { AND: and } : {},
      orderBy: { name: 'asc' },
      include: MEMBERS_INCLUDE,
    });
    return rows.map((g) => this.view(g));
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
      where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
    if (clash) throw new ConflictException(DUPLICATE);
  }
}

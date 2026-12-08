import { Injectable, NotFoundException } from '@nestjs/common';
import { Group } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { CreateGroupDto, UpdateGroupDto } from './groups.dto';
import { mapGroupError } from './groups.errors';

/** A group row plus its member ids, which is all the list and the dialogs need. */
type GroupRow = Group & { vehicles: { vehicleId: string }[] };

const MEMBERS_INCLUDE = { vehicles: { select: { vehicleId: true } } };

@Injectable()
export class GroupsService {
  constructor(private readonly prisma: PrismaService) {}

  private view(g: GroupRow) {
    return {
      id: g.id, name: g.name, createdAt: g.createdAt,
      vehicleIds: g.vehicles.map((v) => v.vehicleId),
      vehicleCount: g.vehicles.length,
    };
  }

  async list() {
    const rows = await this.prisma.group.findMany({ orderBy: { name: 'asc' }, include: MEMBERS_INCLUDE });
    return rows.map((g) => this.view(g));
  }

  async get(id: string) {
    const g = await this.prisma.group.findUnique({ where: { id }, include: MEMBERS_INCLUDE });
    if (!g) throw new NotFoundException('group not found');
    return this.view(g);
  }

  async create(input: CreateGroupDto) {
    const name = input.name.trim();
    try {
      const row = await this.prisma.group.create({
        data: { name, vehicles: { create: unique(input.vehicleIds).map((vehicleId) => ({ vehicleId })) } },
        include: MEMBERS_INCLUDE,
      });
      return this.view(row);
    } catch (error) {
      throw mapGroupError(error, name);
    }
  }

  /** Renames, replaces the membership, or both. Omitting vehicleIds leaves membership alone. */
  async update(id: string, input: UpdateGroupDto) {
    await this.get(id);
    const name = input.name?.trim();
    try {
      await this.prisma.$transaction(async (tx) => {
        if (name !== undefined) await tx.group.update({ where: { id }, data: { name } });
        if (input.vehicleIds !== undefined) {
          await tx.groupVehicle.deleteMany({ where: { groupId: id } });
          const vehicleIds = unique(input.vehicleIds);
          if (vehicleIds.length) {
            await tx.groupVehicle.createMany({ data: vehicleIds.map((vehicleId) => ({ groupId: id, vehicleId })) });
          }
        }
      });
    } catch (error) {
      throw mapGroupError(error, name);
    }
    return this.get(id);
  }

  async remove(id: string) {
    try {
      await this.prisma.group.delete({ where: { id } });
    } catch (error) {
      throw mapGroupError(error);
    }
  }

  /** Adds vehicles to a group; ones already in it are skipped rather than failing. */
  async addVehicles(id: string, vehicleIds: string[]) {
    await this.get(id);
    try {
      const result = await this.prisma.groupVehicle.createMany({
        data: unique(vehicleIds).map((vehicleId) => ({ groupId: id, vehicleId })),
        skipDuplicates: true,
      });
      return { added: result.count, ...(await this.get(id)) };
    } catch (error) {
      throw mapGroupError(error);
    }
  }

  async removeVehicle(id: string, vehicleId: string) {
    await this.get(id);
    const result = await this.prisma.groupVehicle.deleteMany({ where: { groupId: id, vehicleId } });
    if (result.count === 0) throw new NotFoundException('vehicle is not in this group');
    return this.get(id);
  }
}

function unique(ids: string[] | undefined): string[] {
  return [...new Set(ids ?? [])];
}

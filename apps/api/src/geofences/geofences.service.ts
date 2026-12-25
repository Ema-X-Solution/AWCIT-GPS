import { Prisma } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { Actor, vehicleScope } from '../common/vehicle-scope';
import { mapPrismaError } from '../common/prisma-errors';
import { assertShape } from './geofence-shape';
import { CreateGeofenceGroupDto, GeofenceGroupsQuery, RenameGeofenceGroupDto, SetGeofenceGroupZonesDto } from './geofence-groups.dto';
import { GeofenceGroupsService } from './geofence-groups.service';
import { GeofenceDto, UpdateGeofenceDto, VisibilityDto } from './geofences.dto';
import { Injectable } from '@nestjs/common';

const UNKNOWN_GROUP = 'المجموعة غير موجودة';

@Injectable()
export class GeofencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly groups: GeofenceGroupsService,
  ) {}

  /**
   * The zones an account may read: every one for an admin, and for any other account the zones tied to
   * its own vehicles. A zone tied to no vehicle may be drawn around another customer's site, so it is
   * the admin's until it is given to a vehicle.
   */
  async list(actor: Actor | undefined) {
    const scope = await vehicleScope(this.prisma, actor);
    const mine = scope === null ? undefined : { vehicleId: { in: scope } };
    const rows = await this.prisma.geofence.findMany({
      ...(mine ? { where: { vehicles: { some: mine } } } : {}),
      include: { vehicles: { ...(mine ? { where: mine } : {}), select: { vehicleId: true } }, group: { select: { id: true, name: true } } },
      orderBy: { name: 'asc' },
    });
    return rows.map(({ vehicles, group, ...g }) => ({
      ...g,
      groupId: group?.id ?? null,
      groupName: group?.name ?? null,
      vehicleIds: vehicles.map((v) => v.vehicleId),
    }));
  }

  async listGroups(actor: Actor | undefined, query: GeofenceGroupsQuery) {
    return this.groups.list(query, await vehicleScope(this.prisma, actor));
  }

  createGroup(dto: CreateGeofenceGroupDto) { return this.groups.create(dto); }

  renameGroup(id: string, dto: RenameGeofenceGroupDto) {
    return this.groups.rename(id, dto.name);
  }

  setGroupZones(id: string, dto: SetGeofenceGroupZonesDto) {
    return this.groups.setZones(id, dto.geofenceIds);
  }

  async removeGroup(id: string) { await this.groups.remove(id); }

  async create(dto: GeofenceDto) {
    assertShape(dto);
    const { vehicleIds = [], polygon, groupId, ...data } = dto;
    try {
      return await this.prisma.geofence.create({
        data: {
          ...data,
          groupId: groupId ?? null,
          polygon: polygon ? (polygon.map((p) => ({ lat: p.lat, lon: p.lon })) as unknown as Prisma.InputJsonValue) : undefined,
          vehicles: { create: vehicleIds.map((vehicleId) => ({ vehicleId })) },
        },
      });
    } catch (error) {
      throw mapPrismaError(error, { foreignKey: UNKNOWN_GROUP });
    }
  }

  async update(id: string, dto: UpdateGeofenceDto) {
    const current = await this.prisma.geofence.findUniqueOrThrow({ where: { id } });
    const merged = { ...current, ...dto } as GeofenceDto;
    assertShape(merged);
    const { vehicleIds, polygon, groupId, ...data } = dto;
    try {
      return await this.prisma.geofence.update({
        where: { id },
        data: {
          ...data,
          ...(groupId !== undefined ? { groupId } : {}),
          ...(polygon !== undefined ? { polygon: polygon === null ? Prisma.DbNull : (polygon.map((p) => ({ lat: p.lat, lon: p.lon })) as unknown as Prisma.InputJsonValue) } : {}),
          ...(vehicleIds
            ? { vehicles: { deleteMany: {}, create: vehicleIds.map((vehicleId) => ({ vehicleId })) } }
            : {}),
        },
      });
    } catch (error) {
      throw mapPrismaError(error, { foreignKey: UNKNOWN_GROUP });
    }
  }

  async setVisible(id: string, dto: VisibilityDto) {
    return this.prisma.geofence.update({ where: { id }, data: { visible: dto.visible } });
  }

  async remove(id: string) {
    await this.prisma.geofence.delete({ where: { id } });
  }
}

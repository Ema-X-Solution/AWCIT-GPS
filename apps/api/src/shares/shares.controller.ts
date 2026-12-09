import { randomBytes } from 'node:crypto';
import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { IsArray, IsBoolean, IsISO8601, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { AdminOnly, Public } from '../auth/auth.guard';
import { PrismaService } from '../common/prisma.service';

const VEHICLE_FIELDS = { select: { id: true, name: true, plate: true } };

/** The columns every share row carries back to the screen. */
const SHARE_INCLUDE = {
  vehicles: { include: { vehicle: VEHICLE_FIELDS } },
  geofences: { select: { geofenceId: true } },
  landmarks: { select: { landmarkId: true } },
  roads: { select: { roadId: true } },
};

/** What the sharing screen sends to create a link. */
class CreateShareDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  /** The last day the link works; nothing means it does not expire. */
  @IsOptional() @IsISO8601() expiresAt?: string | null;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @IsOptional() @IsString() @MaxLength(500) emails?: string | null;
  /** The devices tab: every vehicle the link covers. */
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) vehicleIds?: string[];
  /** The geofences tab: every zone the link draws. */
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) geofenceIds?: string[];
  /** The landmarks tab: every point the link shows. */
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) landmarkIds?: string[];
  /** The roads tab: every line the link draws. */
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) roadIds?: string[];
}

/** What the edit dialog sends: the same fields the platform's share form has. */
class UpdateShareDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @IsOptional() @IsString() @MaxLength(500) emails?: string | null;
  @IsOptional() @IsISO8601() expiresAt?: string | null;
  /** The active checkbox: off stops the link without removing the row. */
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) vehicleIds?: string[];
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) geofenceIds?: string[];
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) landmarkIds?: string[];
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) roadIds?: string[];
}

interface ShareRecord {
  id: string; name: string; description: string | null; emails: string | null;
  token: string; expiresAt: Date | null; revokedAt: Date | null; createdAt: Date;
  vehicles: { vehicle: { id: string; name: string; plate: string | null } }[];
  geofences: { geofenceId: string }[];
  landmarks: { landmarkId: string }[];
  roads: { roadId: string }[];
}

/** The row the sharing screen draws: the same five columns the platform has. */
function toRow(s: ShareRecord, now = new Date()) {
  const expired = !!s.expiresAt && s.expiresAt.getTime() <= now.getTime();
  const vehicles = s.vehicles.map((v) => v.vehicle);
  const first = vehicles[0];
  return {
    id: s.id, name: s.name, description: s.description, emails: s.emails,
    token: s.token, path: `/share/${s.token}`,
    vehicles, vehicleIds: vehicles.map((v) => v.id),
    // The first vehicle is repeated here so older screens keep drawing a row.
    vehicleId: first?.id ?? null, vehicleName: first?.name ?? '', plate: first?.plate ?? null,
    geofenceIds: s.geofences.map((g) => g.geofenceId),
    landmarkIds: s.landmarks.map((l) => l.landmarkId),
    roadIds: s.roads.map((r) => r.roadId),
    expiresAt: s.expiresAt, expired, active: !s.revokedAt && !expired, createdAt: s.createdAt,
  };
}

/**
 * Share links, managed from the sharing screen. A link covers a set of vehicles and a set of
 * geofences, is read-only, and carries only what the public page draws: names and last positions.
 */
@Controller()
export class SharesController {
  constructor(private readonly prisma: PrismaService) {}

  /** Every link, optionally for one vehicle, newest first. */
  @AdminOnly()
  @Get('shares')
  async list(@Query('vehicleId') vehicleId?: string, @Query('q') q?: string) {
    const term = q?.trim();
    const rows = await this.prisma.vehicleShare.findMany({
      where: {
        ...(vehicleId ? { vehicles: { some: { vehicleId } } } : {}),
        ...(term
          ? {
              OR: [
                { name: { contains: term, mode: 'insensitive' as const } },
                { vehicles: { some: { vehicle: { name: { contains: term, mode: 'insensitive' as const } } } } },
              ],
            }
          : {}),
      },
      include: SHARE_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((r) => toRow(r));
  }

  /** A new link, covering the vehicles the form picked. */
  @AdminOnly()
  @Post('shares')
  async create(@Body() dto: CreateShareDto) {
    const vehicleIds = dto.vehicleIds ?? [];
    const created = await this.prisma.vehicleShare.create({
      data: {
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        emails: dto.emails?.trim() || null,
        token: randomBytes(24).toString('base64url'),
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        vehicles: { create: vehicleIds.map((vehicleId) => ({ vehicleId })) },
        geofences: { create: (dto.geofenceIds ?? []).map((geofenceId) => ({ geofenceId })) },
        landmarks: { create: (dto.landmarkIds ?? []).map((landmarkId) => ({ landmarkId })) },
        roads: { create: (dto.roadIds ?? []).map((roadId) => ({ roadId })) },
      },
      include: SHARE_INCLUDE,
    });
    return toRow(created);
  }

  /** The same link created from a vehicle's own screen, which only names that vehicle. */
  @AdminOnly()
  @Post('vehicles/:id/shares')
  async createForVehicle(@Param('id', ParseUUIDPipe) vehicleId: string, @Body() dto: CreateShareDto) {
    return this.create({ ...dto, vehicleIds: dto.vehicleIds?.length ? dto.vehicleIds : [vehicleId] });
  }

  /** The edit dialog: name, description, addresses, end date, the active switch, and both tabs. */
  @AdminOnly()
  @Patch('shares/:id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateShareDto) {
    await this.prisma.$transaction(async (tx) => {
      await tx.vehicleShare.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
          ...(dto.emails !== undefined ? { emails: dto.emails?.trim() || null } : {}),
          ...(dto.expiresAt !== undefined ? { expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null } : {}),
          ...(dto.active !== undefined ? { revokedAt: dto.active ? null : new Date() } : {}),
        },
      });
      if (dto.vehicleIds) {
        await tx.vehicleShareDevice.deleteMany({ where: { shareId: id } });
        if (dto.vehicleIds.length) {
          await tx.vehicleShareDevice.createMany({ data: dto.vehicleIds.map((vehicleId) => ({ shareId: id, vehicleId })) });
        }
      }
      if (dto.geofenceIds) {
        await tx.vehicleShareGeofence.deleteMany({ where: { shareId: id } });
        if (dto.geofenceIds.length) {
          await tx.vehicleShareGeofence.createMany({
            data: dto.geofenceIds.map((geofenceId) => ({ shareId: id, geofenceId })),
          });
        }
      }
      if (dto.landmarkIds) {
        await tx.vehicleShareLandmark.deleteMany({ where: { shareId: id } });
        if (dto.landmarkIds.length) {
          await tx.vehicleShareLandmark.createMany({
            data: dto.landmarkIds.map((landmarkId) => ({ shareId: id, landmarkId })),
          });
        }
      }
      if (dto.roadIds) {
        await tx.vehicleShareRoad.deleteMany({ where: { shareId: id } });
        if (dto.roadIds.length) {
          await tx.vehicleShareRoad.createMany({ data: dto.roadIds.map((roadId) => ({ shareId: id, roadId })) });
        }
      }
    });
    const row = await this.prisma.vehicleShare.findUnique({ where: { id }, include: SHARE_INCLUDE });
    return row ? toRow(row) : null;
  }

  /** The delete action: the row goes for good, as the platform's own delete does. */
  @AdminOnly()
  @Delete('shares/:id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.vehicleShare.delete({ where: { id } });
  }

  /** What a share link opens: the vehicles it covers, their last positions, and the zones. */
  @Public()
  @Get('public/shares/:token')
  async open(@Param('token') token: string) {
    const share = await this.prisma.vehicleShare.findUnique({
      where: { token },
      include: {
        vehicles: {
          include: {
            vehicle: {
              select: {
                id: true, name: true, plate: true, lastLat: true, lastLon: true, lastSpeedKmh: true,
                lastPositionAt: true, lastHeading: true, lastAddress: true, ignition: true,
              },
            },
          },
        },
        geofences: {
          include: {
            geofence: {
              select: { id: true, name: true, shape: true, color: true, centerLat: true, centerLon: true, radiusM: true, polygon: true },
            },
          },
        },
        landmarks: { include: { landmark: true } },
        roads: { include: { road: true } },
      },
    });
    const now = new Date();
    if (!share || share.revokedAt) return { available: false, reason: 'revoked' as const };
    if (share.expiresAt && share.expiresAt.getTime() <= now.getTime()) return { available: false, reason: 'expired' as const };
    const vehicles = share.vehicles.map(({ vehicle: v }) => ({
      id: v.id, name: v.name, plate: v.plate,
      lat: v.lastLat, lon: v.lastLon, speedKmh: v.lastSpeedKmh, heading: v.lastHeading,
      lastPositionAt: v.lastPositionAt, address: v.lastAddress, ignition: v.ignition,
    }));
    return {
      available: true as const,
      name: share.name,
      description: share.description,
      expiresAt: share.expiresAt,
      vehicles,
      geofences: share.geofences.map((g) => g.geofence),
      landmarks: share.landmarks.map((l) => l.landmark),
      roads: share.roads.map((r) => r.road),
      // The first vehicle is repeated here so the page keeps working while it draws one at a time.
      vehicle: vehicles[0],
    };
  }
}

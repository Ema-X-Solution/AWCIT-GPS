import { randomBytes } from 'node:crypto';
import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { IsISO8601, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AdminOnly, Public } from '../auth/auth.guard';
import { PrismaService } from '../common/prisma.service';

/** What the sharing screen sends to create a link. */
class CreateShareDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  /** The last day the link works; nothing means it does not expire. */
  @IsOptional() @IsISO8601() expiresAt?: string | null;
}

/** A new end date for a link; nothing means it stops expiring. */
class ExtendShareDto {
  @IsOptional() @IsISO8601() expiresAt?: string | null;
}

/** The row the sharing screen draws: the same five columns the platform has. */
function toRow(s: {
  id: string; name: string; token: string; vehicleId: string; expiresAt: Date | null;
  revokedAt: Date | null; createdAt: Date; vehicle: { name: string; plate: string | null };
}, now = new Date()) {
  const expired = !!s.expiresAt && s.expiresAt.getTime() <= now.getTime();
  return {
    id: s.id, name: s.name, token: s.token, path: `/share/${s.token}`,
    vehicleId: s.vehicleId, vehicleName: s.vehicle.name, plate: s.vehicle.plate,
    expiresAt: s.expiresAt, expired, active: !s.revokedAt && !expired, createdAt: s.createdAt,
  };
}

/**
 * Share links, one per vehicle, managed from the sharing screen. A link is read-only and carries
 * only what the public page draws: the vehicle name and its last position.
 */
@Controller()
export class SharesController {
  constructor(private readonly prisma: PrismaService) {}

  /** Every link, optionally for one vehicle, newest first. */
  @AdminOnly()
  @Get('shares')
  async list(@Query('vehicleId') vehicleId?: string, @Query('q') q?: string) {
    const rows = await this.prisma.vehicleShare.findMany({
      where: {
        ...(vehicleId ? { vehicleId } : {}),
        ...(q?.trim()
          ? { OR: [{ name: { contains: q.trim(), mode: 'insensitive' } }, { vehicle: { name: { contains: q.trim(), mode: 'insensitive' } } }] }
          : {}),
      },
      include: { vehicle: { select: { name: true, plate: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((r) => toRow(r));
  }

  @AdminOnly()
  @Post('vehicles/:id/shares')
  async create(@Param('id', ParseUUIDPipe) vehicleId: string, @Body() dto: CreateShareDto) {
    const created = await this.prisma.vehicleShare.create({
      data: {
        vehicleId,
        name: dto.name.trim(),
        token: randomBytes(24).toString('base64url'),
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
      },
      include: { vehicle: { select: { name: true, plate: true } } },
    });
    return toRow(created);
  }

  /** Moves the end date, which is the menu's تمديد. */
  @AdminOnly()
  @Patch('shares/:id')
  async extend(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ExtendShareDto) {
    const row = await this.prisma.vehicleShare.update({
      where: { id },
      data: { expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null },
      include: { vehicle: { select: { name: true, plate: true } } },
    });
    return toRow(row);
  }

  /** Ends the link now. The row stays, so the screen can still show it as ended. */
  @AdminOnly()
  @Delete('shares/:id')
  @HttpCode(204)
  async revoke(@Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.vehicleShare.update({ where: { id }, data: { revokedAt: new Date() } });
  }

  /** What a share link opens: the vehicle's name and last position, and nothing else. */
  @Public()
  @Get('public/shares/:token')
  async open(@Param('token') token: string) {
    const share = await this.prisma.vehicleShare.findUnique({
      where: { token },
      include: {
        vehicle: {
          select: {
            id: true, name: true, plate: true, lastLat: true, lastLon: true, lastSpeedKmh: true,
            lastPositionAt: true, lastHeading: true, lastAddress: true, ignition: true,
          },
        },
      },
    });
    const now = new Date();
    if (!share || share.revokedAt) return { available: false, reason: 'revoked' as const };
    if (share.expiresAt && share.expiresAt.getTime() <= now.getTime()) return { available: false, reason: 'expired' as const };
    return {
      available: true as const,
      name: share.name,
      expiresAt: share.expiresAt,
      vehicle: {
        id: share.vehicle.id, name: share.vehicle.name, plate: share.vehicle.plate,
        lat: share.vehicle.lastLat, lon: share.vehicle.lastLon,
        speedKmh: share.vehicle.lastSpeedKmh, heading: share.vehicle.lastHeading,
        lastPositionAt: share.vehicle.lastPositionAt, address: share.vehicle.lastAddress,
        ignition: share.vehicle.ignition,
      },
    };
  }
}

import { randomUUID } from 'node:crypto';
import { PrismaService } from '../common/prisma.service';
import { newShareToken, openShareToken, sealShareToken, shareTokenLookup, shareTokenSupported } from './share-token';
import { CreateShareDto, UpdateShareDto } from './shares.dto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { publicVehicleCard, PublicCardDevice } from '../common/public-vehicle';
import { VehiclesService } from '../vehicles/vehicles.service';

const VEHICLE_FIELDS = { select: { id: true, name: true, plate: true } };

const SHARE_INCLUDE = {
  vehicles: { include: { vehicle: VEHICLE_FIELDS } },
  geofences: { select: { geofenceId: true } },
  landmarks: { select: { landmarkId: true } },
  roads: { select: { roadId: true } },
};

interface ShareRecord {
  id: string; name: string; description: string | null; emails: string | null;
  token: string; tokenCipher?: string | null; expiresAt: Date | null; revokedAt: Date | null; createdAt: Date;
  vehicles: { vehicle: { id: string; name: string; plate: string | null } }[];
  geofences: { geofenceId: string }[];
  landmarks: { landmarkId: string }[];
  roads: { roadId: string }[];
}

function toRow(s: ShareRecord, now = new Date()) {
  const expired = !!s.expiresAt && s.expiresAt.getTime() <= now.getTime();
  const vehicles = s.vehicles.map((v) => v.vehicle);
  const first = vehicles[0];
  // The token is read back from its sealed copy. A row written before the column existed carries the
  // token in the old column, which is handed back as it is: it still opens, and the next write seals it.
  const token = openShareToken(s.tokenCipher) ?? (shareTokenSupported() ? null : s.token) ?? s.token;
  return {
    id: s.id, name: s.name, description: s.description, emails: s.emails,
    token, path: `/share/${token}`,
    vehicles, vehicleIds: vehicles.map((v) => v.id),
    // The first vehicle is repeated here so older screens keep drawing a row.
    vehicleId: first?.id ?? null, vehicleName: first?.name ?? '', plate: first?.plate ?? null,
    geofenceIds: s.geofences.map((g) => g.geofenceId),
    landmarkIds: s.landmarks.map((l) => l.landmarkId),
    roadIds: s.roads.map((r) => r.roadId),
    expiresAt: s.expiresAt, expired, active: !s.revokedAt && !expired, createdAt: s.createdAt,
  };
}

/** What a public share page reads: the vehicles with their last position, and the drawn layers. */
const OPEN_INCLUDE = {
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
  };

@Injectable()
export class SharesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly vehiclesService: VehiclesService,
  ) {}

  /**
   * The public cards of the vehicles a link covers: the dashboard card's rows, worked out the same way
   * the dashboard works them out (the vehicle's own record carries the status, the driver and the io
   * map; the newest position carries the satellites and the altitude; the device carries the model and
   * the protocol), then cut down by publicVehicleCard.
   */
  private async publicVehicles(ids: string[]): Promise<Record<string, unknown>[]> {
    if (!ids.length) return [];
    const devices = await this.prisma.device.findMany({
      where: { vehicleId: { in: ids } },
      select: { vehicleId: true, model: true, protocol: true },
      orderBy: { createdAt: 'asc' },
    });
    const deviceOf = new Map<string, PublicCardDevice>();
    for (const device of devices) {
      if (device.vehicleId && !deviceOf.has(device.vehicleId)) {
        deviceOf.set(device.vehicleId, { model: device.model, protocol: device.protocol });
      }
    }
    // Today's distance, the one row the strip reads from the trips rather than the vehicle.
    const trips = await this.prisma.$queryRaw<{ vehicle_id: string; distance_m: number }[]>`
      SELECT vehicle_id, coalesce(sum(distance_m), 0)::float8 AS distance_m
      FROM trips
      WHERE vehicle_id = ANY(${ids}::uuid[]) AND started_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Riyadh') AT TIME ZONE 'Asia/Riyadh')
      GROUP BY vehicle_id`.catch(() => []);
    const dayOf = new Map(trips.map((row) => [row.vehicle_id, { distanceM: Number(row.distance_m) || 0 }]));
    const cards: Record<string, unknown>[] = [];
    for (const id of ids) {
      const full = await this.vehiclesService.get(id).catch(() => null);
      if (full) {
        cards.push(publicVehicleCard(
          full as unknown as Record<string, unknown>, deviceOf.get(id) ?? null, dayOf.get(id) ?? { distanceM: 0 },
        ));
      }
    }
    return cards;
  }

  /**
   * A one-minute ticket that opens the live socket for one share, and for nothing else.
   *
   * The ticket names the share and the vehicles it covers, so the gateway never has to decide what a
   * stranger may see: it is signed for exactly this share, spent once, and refused as soon as the
   * share is revoked or expired - the page asks for a new one every minute, so a revoked link stops
   * moving within that minute and cannot open a socket again.
   */
  async wsTicket(token: string) {
    const share = await this.prisma.vehicleShare.findUnique({
      // The row is found by the HMAC of the token, the same way open() finds it: the column holds the
      // lookup value, never the token itself.
      where: { token: shareTokenLookup(token) },
      select: { id: true, revokedAt: true, expiresAt: true, vehicles: { select: { vehicleId: true } } },
    });
    if (!share || share.revokedAt || (share.expiresAt && share.expiresAt.getTime() <= Date.now())) {
      throw new NotFoundException('share not available');
    }
    const claims = { scope: 'share', share: share.id, vehicles: share.vehicles.map((row) => row.vehicleId) };
    const ticket = await this.jwt.signAsync(claims, { expiresIn: '60s', jwtid: randomUUID() });
    return { ticket, expiresIn: 60 };
  }

  async list(vehicleId?: string, q?: string) {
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

  async create(dto: CreateShareDto) {
    const vehicleIds = dto.vehicleIds ?? [];
    // The link is handed out once, here, and its token is stored sealed: the screen can show the same
    // link again from the list, and the database holds no token that can be read without the key.
    const token = newShareToken();
    const created = await this.prisma.vehicleShare.create({
      data: {
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        emails: dto.emails?.trim() || null,
        token: shareTokenLookup(token),
        tokenCipher: sealShareToken(token),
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

  async createForVehicle(vehicleId: string, dto: CreateShareDto) {
    return this.create({ ...dto, vehicleIds: dto.vehicleIds?.length ? dto.vehicleIds : [vehicleId] });
  }

  async update(id: string, dto: UpdateShareDto) {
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

  async remove(id: string) {
    await this.prisma.vehicleShare.delete({ where: { id } });
  }

  async open(token: string) {
    // Look the row up by the HMAC of the token in the link. A share made before the token was sealed
    // still carries the token itself, so that one is tried second and sealed on the spot.
    let share = await this.prisma.vehicleShare.findUnique({
      where: { token: shareTokenLookup(token) },
      include: OPEN_INCLUDE,
    });
    if (!share) {
      // A share made before the token was sealed carries it in the clear. It still opens, and the moment
      // it does the row is rewritten: the HMAC in the lookup column, the token sealed beside it.
      const legacy = await this.prisma.vehicleShare.findUnique({ where: { token }, include: OPEN_INCLUDE });
      if (legacy) {
        await this.prisma.vehicleShare
          .update({ where: { id: legacy.id }, data: { token: shareTokenLookup(token), tokenCipher: sealShareToken(token) } })
          .catch(() => undefined);
        share = legacy;
      }
    }
    const now = new Date();
    if (!share || share.revokedAt) return { available: false, reason: 'revoked' as const };
    if (share.expiresAt && share.expiresAt.getTime() <= now.getTime()) return { available: false, reason: 'expired' as const };
    const vehicles = await this.publicVehicles(share.vehicles.map(({ vehicle }) => vehicle.id));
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

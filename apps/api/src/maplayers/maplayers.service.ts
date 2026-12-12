import { PrismaService } from '../common/prisma.service';
import { CreateLandmarkDto, UpdateLandmarkDto, CreateRoadDto, UpdateRoadDto, CreateGroupDto } from './maplayers.dto';
import { Injectable } from '@nestjs/common';

@Injectable()
export class MapLayersService {
  constructor(private readonly prisma: PrismaService) {}

  listLandmarks() {
    return this.prisma.landmark.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
  }

  createLandmark(dto: CreateLandmarkDto) {
    return this.prisma.landmark.create({
      data: {
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        icon: dto.icon || 'pin',
        lat: dto.lat,
        lon: dto.lon,
        groupId: dto.groupId ?? null,
      },
    });
  }

  async updateLandmark(id: string, dto: UpdateLandmarkDto) {
    return this.prisma.landmark.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.icon !== undefined ? { icon: dto.icon } : {}),
        ...(dto.lat !== undefined ? { lat: dto.lat } : {}),
        ...(dto.lon !== undefined ? { lon: dto.lon } : {}),
        ...(dto.groupId !== undefined ? { groupId: dto.groupId } : {}),
      },
    });
  }

  async removeLandmark(id: string) {
    await this.prisma.landmark.delete({ where: { id } });
  }

  listRoads() {
    return this.prisma.road.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
  }

  createRoad(dto: CreateRoadDto) {
    return this.prisma.road.create({
      data: {
        name: dto.name.trim(),
        color: dto.color || '#1938ff',
        points: dto.points as unknown as object,
        groupId: dto.groupId ?? null,
      },
    });
  }

  async updateRoad(id: string, dto: UpdateRoadDto) {
    return this.prisma.road.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.color !== undefined ? { color: dto.color } : {}),
        ...(dto.points !== undefined ? { points: dto.points as unknown as object } : {}),
        ...(dto.groupId !== undefined ? { groupId: dto.groupId } : {}),
      },
    });
  }

  async removeRoad(id: string) {
    await this.prisma.road.delete({ where: { id } });
  }

  listGroups() {
    return this.prisma.mapGroup.findMany({ orderBy: { createdAt: 'asc' } });
  }

  createGroup(dto: CreateGroupDto) {
    return this.prisma.mapGroup.create({ data: { name: dto.name.trim(), kind: dto.kind || 'landmark' } });
  }
}

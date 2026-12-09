import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { IsArray, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { AdminOnly } from '../auth/auth.guard';
import { PrismaService } from '../common/prisma.service';

/** One point of a road, in the order the line is drawn. */
class PointDto {
  @IsNumber() @Min(-90) @Max(90) lat!: number;
  @IsNumber() @Min(-180) @Max(180) lon!: number;
}

class CreateLandmarkDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  /** The pin glyph the list shows, e.g. "pin", "home", "fuel". */
  @IsOptional() @IsString() @MaxLength(40) icon?: string;
  @IsNumber() @Min(-90) @Max(90) lat!: number;
  @IsNumber() @Min(-180) @Max(180) lon!: number;
  @IsOptional() @IsUUID('4') groupId?: string | null;
}

class UpdateLandmarkDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @IsOptional() @IsString() @MaxLength(40) icon?: string;
  @IsOptional() @IsNumber() @Min(-90) @Max(90) lat?: number;
  @IsOptional() @IsNumber() @Min(-180) @Max(180) lon?: number;
  @IsOptional() @IsUUID('4') groupId?: string | null;
}

class CreateRoadDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(20) color?: string;
  @IsArray() points!: PointDto[];
  @IsOptional() @IsUUID('4') groupId?: string | null;
}

class UpdateRoadDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(20) color?: string;
  @IsOptional() @IsArray() points?: PointDto[];
  @IsOptional() @IsUUID('4') groupId?: string | null;
}

class CreateGroupDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  /** "landmark" or "road": the platform keeps one list of groups per layer. */
  @IsOptional() @IsString() @MaxLength(20) kind?: string;
}

/**
 * The two map layers the platform has beside vehicles and zones: landmarks (a point with a pin
 * glyph) and roads (a coloured line). Both can be attached to a share link.
 */
@Controller()
export class MapLayersController {
  constructor(private readonly prisma: PrismaService) {}

  @AdminOnly()
  @Get('landmarks')
  listLandmarks() {
    return this.prisma.landmark.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
  }

  @AdminOnly()
  @Post('landmarks')
  createLandmark(@Body() dto: CreateLandmarkDto) {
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

  @AdminOnly()
  @Patch('landmarks/:id')
  async updateLandmark(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLandmarkDto) {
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

  @AdminOnly()
  @Delete('landmarks/:id')
  @HttpCode(204)
  async removeLandmark(@Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.landmark.delete({ where: { id } });
  }

  @AdminOnly()
  @Get('roads')
  listRoads() {
    return this.prisma.road.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
  }

  @AdminOnly()
  @Post('roads')
  createRoad(@Body() dto: CreateRoadDto) {
    return this.prisma.road.create({
      data: {
        name: dto.name.trim(),
        color: dto.color || '#1938ff',
        points: dto.points as unknown as object,
        groupId: dto.groupId ?? null,
      },
    });
  }

  @AdminOnly()
  @Patch('roads/:id')
  async updateRoad(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRoadDto) {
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

  @AdminOnly()
  @Delete('roads/:id')
  @HttpCode(204)
  async removeRoad(@Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.road.delete({ where: { id } });
  }

  @AdminOnly()
  @Get('map-groups')
  listGroups() {
    return this.prisma.mapGroup.findMany({ orderBy: { createdAt: 'asc' } });
  }

  @AdminOnly()
  @Post('map-groups')
  createGroup(@Body() dto: CreateGroupDto) {
    return this.prisma.mapGroup.create({ data: { name: dto.name.trim(), kind: dto.kind || 'landmark' } });
  }
}

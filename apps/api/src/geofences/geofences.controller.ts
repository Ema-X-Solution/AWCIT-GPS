import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsLatitude, IsLongitude, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { Prisma } from '@awcit/db';
import { AdminOnly } from '../auth/auth.guard';
import { PrismaService } from '../common/prisma.service';
import { assertShape, GeofenceShape } from './geofence-shape';

class FencePointDto {
  @IsLatitude() lat!: number;
  @IsLongitude() lon!: number;
}

/** The fields the platform's form sends. Every one of them is optional on an update. */
class GeofenceDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @IsIn(['polygon', 'circle']) shape: GeofenceShape = 'polygon';
  @Matches(/^#[0-9a-fA-F]{6}$/) color = '#7d7d7d';
  @IsOptional() @IsBoolean() visible?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(300) speedLimitKmh?: number | null;
  @IsOptional() @IsLatitude() centerLat?: number | null;
  @IsOptional() @IsLongitude() centerLon?: number | null;
  @IsOptional() @IsNumber() @Min(10) @Max(100000) radiusM?: number | null;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => FencePointDto) polygon?: FencePointDto[] | null;
  @IsOptional() @IsBoolean() alertOnEnter?: boolean;
  @IsOptional() @IsBoolean() alertOnExit?: boolean;
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) vehicleIds?: string[];
}

class UpdateGeofenceDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsIn(['polygon', 'circle']) shape?: GeofenceShape;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) color?: string;
  @IsOptional() @IsBoolean() visible?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(300) speedLimitKmh?: number | null;
  @IsOptional() @IsLatitude() centerLat?: number | null;
  @IsOptional() @IsLongitude() centerLon?: number | null;
  @IsOptional() @IsNumber() @Min(10) @Max(100000) radiusM?: number | null;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => FencePointDto) polygon?: FencePointDto[] | null;
  @IsOptional() @IsBoolean() alertOnEnter?: boolean;
  @IsOptional() @IsBoolean() alertOnExit?: boolean;
  @IsOptional() @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) vehicleIds?: string[];
}

class VisibilityDto {
  @IsBoolean() visible!: boolean;
}

@Controller('geofences')
export class GeofencesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list() {
    const rows = await this.prisma.geofence.findMany({
      include: { vehicles: { select: { vehicleId: true } } },
      orderBy: { name: 'asc' },
    });
    return rows.map(({ vehicles, ...g }) => ({ ...g, vehicleIds: vehicles.map((v) => v.vehicleId) }));
  }

  @AdminOnly()
  @Post()
  async create(@Body() dto: GeofenceDto) {
    assertShape(dto);
    const { vehicleIds = [], polygon, ...data } = dto;
    return this.prisma.geofence.create({
      data: {
        ...data,
        polygon: polygon ? (polygon.map((p) => ({ lat: p.lat, lon: p.lon })) as unknown as Prisma.InputJsonValue) : undefined,
        vehicles: { create: vehicleIds.map((vehicleId) => ({ vehicleId })) },
      },
    });
  }

  @AdminOnly()
  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateGeofenceDto) {
    const current = await this.prisma.geofence.findUniqueOrThrow({ where: { id } });
    const merged = { ...current, ...dto } as GeofenceDto;
    assertShape(merged);
    const { vehicleIds, polygon, ...data } = dto;
    return this.prisma.geofence.update({
      where: { id },
      data: {
        ...data,
        ...(polygon !== undefined ? { polygon: polygon === null ? Prisma.DbNull : (polygon.map((p) => ({ lat: p.lat, lon: p.lon })) as unknown as Prisma.InputJsonValue) } : {}),
        ...(vehicleIds
          ? { vehicles: { deleteMany: {}, create: vehicleIds.map((vehicleId) => ({ vehicleId })) } }
          : {}),
      },
    });
  }

  /** The eye in the list and the table: one field, no need to send the whole zone back. */
  @AdminOnly()
  @Patch(':id/visibility')
  async setVisible(@Param('id', ParseUUIDPipe) id: string, @Body() dto: VisibilityDto) {
    return this.prisma.geofence.update({ where: { id }, data: { visible: dto.visible } });
  }

  @AdminOnly()
  @Delete(':id')
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.geofence.delete({ where: { id } });
  }
}

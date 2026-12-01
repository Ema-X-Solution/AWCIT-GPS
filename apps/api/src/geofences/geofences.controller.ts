import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ArrayUnique, IsArray, IsBoolean, IsLatitude, IsLongitude, IsNumber, IsOptional, IsString, IsUUID, Max, Min, MinLength } from 'class-validator';
import { AdminOnly } from '../auth/auth.guard';
import { PrismaService } from '../common/prisma.service';

class CreateGeofenceDto {
  @IsString() @MinLength(1) name!: string;
  @IsLatitude() centerLat!: number;
  @IsLongitude() centerLon!: number;
  @IsNumber() @Min(20) @Max(100000) radiusM!: number;
  @IsOptional() @IsBoolean() alertOnEnter?: boolean;
  @IsOptional() @IsBoolean() alertOnExit?: boolean;
  @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) vehicleIds!: string[];
}

@Controller('geofences')
export class GeofencesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list() {
    const rows = await this.prisma.geofence.findMany({ include: { vehicles: { select: { vehicleId: true } } }, orderBy: { name: 'asc' } });
    return rows.map(({ vehicles, ...g }) => ({ ...g, vehicleIds: vehicles.map((v) => v.vehicleId) }));
  }

  @AdminOnly()
  @Post()
  async create(@Body() dto: CreateGeofenceDto) {
    const { vehicleIds, ...data } = dto;
    return this.prisma.geofence.create({
      data: { ...data, shape: 'circle', vehicles: { create: vehicleIds.map((vehicleId) => ({ vehicleId })) } },
    });
  }

  @AdminOnly()
  @Delete(':id')
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.geofence.delete({ where: { id } });
  }
}

import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { mapPrismaError } from '../common/prisma-errors';
import { AdminOnly } from '../auth/auth.guard';
import { PrismaService } from '../common/prisma.service';

class CreateDeviceDto {
  @Matches(/^\d{15}$/, { message: 'IMEI must be 15 digits' }) imei!: string;
  @IsOptional() @IsString() model?: string;
  @IsOptional() @IsString() protocol?: string;
  @IsOptional() @IsUUID() vehicleId?: string;
}
class UpdateDeviceDto {
  @IsOptional() @IsString() model?: string;
  /** Switching a device off takes its vehicle out of the active ones (the "inactive" state). */
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsUUID() vehicleId?: string | null;
}

@AdminOnly()
@Controller('devices')
export class DevicesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get() list() { return this.prisma.device.findMany({ orderBy: { createdAt: 'desc' }, include: { vehicle: { select: { id: true, name: true } } } }); }
  @Post() async create(@Body() dto: CreateDeviceDto) {
    try {
      return await this.prisma.device.create({ data: dto });
    } catch (error) {
      mapPrismaError(error, { unique: 'IMEI already registered' });
    }
  }

  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDeviceDto) {
    const device = await this.prisma.device.update({ where: { id }, data: dto });
    if (dto.vehicleId !== undefined) {
      // Keep history rows pointing at the vehicle the device is on now.
      await this.prisma.$executeRaw`UPDATE positions SET vehicle_id = ${dto.vehicleId}::uuid WHERE device_id = ${id}::uuid AND vehicle_id IS NULL`;
    }
    return device;
  }

  @Delete(':id') async remove(@Param('id', ParseUUIDPipe) id: string) { await this.prisma.device.delete({ where: { id } }); }
}

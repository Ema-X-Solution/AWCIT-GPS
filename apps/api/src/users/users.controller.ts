import { Body, Controller, Get, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { IsArray, IsUUID } from 'class-validator';
import { AdminOnly } from '../auth/auth.guard';
import { PrismaService } from '../common/prisma.service';

/** The vehicles an account is given. Sending the full list replaces the old one. */
class SetUserVehiclesDto {
  @IsArray() @IsUUID('4', { each: true }) vehicleIds!: string[];
}

/**
 * The accounts and the vehicles each one may see. Admin only: this is the screen that hands a
 * customer their vehicles, which is what the viewer scope reads.
 */
@AdminOnly()
@Controller('users')
export class UsersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list() {
    const rows = await this.prisma.user.findMany({
      select: { id: true, email: true, role: true, vehicleAccess: { select: { vehicleId: true } } },
      orderBy: { email: 'asc' },
    });
    return rows.map((u) => ({
      id: u.id, email: u.email, role: u.role,
      vehicles: u.vehicleAccess.length,
      vehicleIds: u.vehicleAccess.map((v) => v.vehicleId),
    }));
  }

  @Put(':id/vehicles')
  async setVehicles(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetUserVehiclesDto) {
    await this.prisma.$transaction([
      this.prisma.vehicleAccess.deleteMany({ where: { userId: id, vehicleId: { notIn: dto.vehicleIds } } }),
      ...dto.vehicleIds.map((vehicleId) =>
        this.prisma.vehicleAccess.upsert({
          where: { vehicleId_userId: { vehicleId, userId: id } },
          create: { vehicleId, userId: id },
          update: {},
        }),
      ),
    ]);
    const rows = await this.prisma.vehicleAccess.findMany({ where: { userId: id }, select: { vehicleId: true } });
    return { vehicleIds: rows.map((r) => r.vehicleId) };
  }
}

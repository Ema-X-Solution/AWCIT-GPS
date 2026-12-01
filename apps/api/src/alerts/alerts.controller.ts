import { Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { AlertType } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';

@Controller('alerts')
export class AlertsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list(@Query('type') type?: string, @Query('unread') unread?: string, @Query('vehicleId') vehicleId?: string) {
    return this.prisma.alert.findMany({
      where: {
        ...(type && type in AlertType ? { type: type as AlertType } : {}),
        ...(unread === 'true' ? { readAt: null } : {}),
        ...(vehicleId ? { vehicleId } : {}),
      },
      include: { vehicle: { select: { id: true, name: true, plate: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  @Post(':id/read')
  markRead(@Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.alert.update({ where: { id }, data: { readAt: new Date() } });
  }

  @Post('read-all')
  async markAllRead() {
    const r = await this.prisma.alert.updateMany({ where: { readAt: null }, data: { readAt: new Date() } });
    return { updated: r.count };
  }
}

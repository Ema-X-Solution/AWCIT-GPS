import { Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { AlertType } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { Actor, vehicleScope } from '../common/vehicle-scope';

/** The signed-in account, set by the auth guard. */
type Authed = { user: Actor };

@Controller('alerts')
export class AlertsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(
    @Req() req: Authed,
    @Query('type') type?: string,
    @Query('unread') unread?: string,
    @Query('vehicleId') vehicleId?: string,
  ) {
    const userId = req.user.sub;
    const scope = await vehicleScope(this.prisma, req.user);
    const rows = await this.prisma.alert.findMany({
      where: {
        // Only alerts about vehicles this account may see.
        ...(scope === null ? {} : { vehicleId: { in: scope } }),
        ...(type && type in AlertType ? { type: type as AlertType } : {}),
        // "Unread" is now a question about this account: one person reading an alert no longer
        // hides it from everyone else.
        ...(unread === 'true' ? { reads: { none: { userId } } } : {}),
        ...(vehicleId ? { vehicleId } : {}),
      },
      include: {
        vehicle: { select: { id: true, name: true, plate: true } },
        reads: { where: { userId }, select: { readAt: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map(({ reads, ...alert }) => ({ ...alert, readAt: reads[0]?.readAt ?? null }));
  }

  @Post(':id/read')
  async markRead(@Req() req: Authed, @Param('id', ParseUUIDPipe) id: string) {
    const row = await this.prisma.alertRead.upsert({
      where: { alertId_userId: { alertId: id, userId: req.user.sub } },
      create: { alertId: id, userId: req.user.sub },
      update: { readAt: new Date() },
      select: { alertId: true, readAt: true },
    });
    return { id: row.alertId, readAt: row.readAt };
  }

  @Post('read-all')
  async markAllRead(@Req() req: Authed) {
    const userId = req.user.sub;
    const scope = await vehicleScope(this.prisma, req.user);
    const unread = await this.prisma.alert.findMany({
      where: { reads: { none: { userId } }, ...(scope === null ? {} : { vehicleId: { in: scope } }) },
      select: { id: true },
      take: 5000,
    });
    if (unread.length) {
      await this.prisma.alertRead.createMany({ data: unread.map((a) => ({ alertId: a.id, userId })), skipDuplicates: true });
    }
    return { updated: unread.length };
  }
}

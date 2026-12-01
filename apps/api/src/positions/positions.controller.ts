import { Controller, Get, Param, ParseUUIDPipe, Query, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';

@Controller('vehicles/:id')
export class PositionsController {
  constructor(private readonly prisma: PrismaService) {}

  /** History for a time range, valid GPS points only, oldest first. Capped to keep responses small. */
  @Get('positions')
  async positions(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('limit') limit = '5000',
  ) {
    const f = new Date(from), t = new Date(to);
    if (isNaN(f.getTime()) || isNaN(t.getTime())) throw new BadRequestException('from and to must be ISO dates');
    const rows = await this.prisma.position.findMany({
      where: { vehicleId: id, ts: { gte: f, lte: t }, gpsValid: true },
      orderBy: { ts: 'asc' },
      take: Math.min(Number(limit) || 5000, 20000),
      select: { ts: true, lat: true, lon: true, speedKmh: true, heading: true },
    });
    return rows;
  }

  @Get('trips')
  trips(@Param('id', ParseUUIDPipe) id: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.prisma.trip.findMany({
      where: {
        vehicleId: id,
        ...(from || to ? { startedAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } } : {}),
      },
      orderBy: { startedAt: 'desc' },
      take: 200,
    });
  }
}

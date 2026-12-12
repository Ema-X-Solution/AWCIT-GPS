import { Controller, Get, Param, ParseUUIDPipe, Query, BadRequestException, Req } from '@nestjs/common';
import { Actor, assertVehicleAccess } from '../common/vehicle-scope';
import { PrismaService } from '../common/prisma.service';

/** A whole number in [1, max], or the fallback when the caller sent nothing. */
function positiveInt(value: string | undefined, fallback: number, max: number, name = 'limit'): number {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  // A negative take is not an error to Prisma: it reads from the end of the result and quietly
  // flips the page, so the value is rejected here instead of reaching the database.
  if (!Number.isInteger(n) || n < 1) throw new BadRequestException(`${name} must be a positive whole number`);
  return Math.min(n, max);
}

function isoDate(value: string | undefined, name: string): Date | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  if (isNaN(d.getTime())) throw new BadRequestException(`${name} must be an ISO date`);
  return d;
}

/** The request, as far as these routes read it. */
type Authed = { user: Actor };

@Controller('vehicles/:id')
export class PositionsController {
  constructor(private readonly prisma: PrismaService) {}

  /** History for a time range, valid GPS points only, oldest first. Capped to keep responses small. */
  @Get('positions')
  async positions(
    @Req() req: Authed,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('limit') limit?: string,
  ) {
    await assertVehicleAccess(this.prisma, req.user, id);
    const f = isoDate(from, 'from'), t = isoDate(to, 'to');
    if (f && t && t < f) throw new BadRequestException('to must not be before from');
    if (!f || !t) throw new BadRequestException('from and to must be ISO dates');
    const rows = await this.prisma.position.findMany({
      where: { vehicleId: id, ts: { gte: f, lte: t }, gpsValid: true },
      orderBy: { ts: 'asc' },
      take: positiveInt(limit, 5000, 20000),
      select: { ts: true, lat: true, lon: true, speedKmh: true, heading: true },
    });
    return rows;
  }

  /**
   * Trips in a time range, newest first. `limit` defaults to 200 and cannot go past 2000; a report
   * that needs the whole range asks for the larger page instead of silently totalling a cut list.
   */
  @Get('trips')
  async trips(
    @Req() req: Authed,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('offset') offset?: string,
    @Query('limit') limit?: string,
  ) {
    await assertVehicleAccess(this.prisma, req.user, id);
    const f = isoDate(from, 'from'), t = isoDate(to, 'to');
    if (f && t && t < f) throw new BadRequestException('to must not be before from');
    const skip = Number(offset ?? 0);
    if (!Number.isInteger(skip) || skip < 0 || skip > 2147483647) throw new BadRequestException('Invalid offset');
    return this.prisma.trip.findMany({
      where: {
        vehicleId: id,
        ...(f || t ? { startedAt: { ...(f ? { gte: f } : {}), ...(t ? { lte: t } : {}) } } : {}),
      },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      skip,
      take: positiveInt(limit, 200, 2000),
    });
  }
}

import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { PrismaService } from '../common/prisma.service';
import { Actor, scopedVehicleIds, vehicleScope } from '../common/vehicle-scope';
import { AlertEventsService } from './alerts-events.service';
import { AlertEventsQuery, AlertRuleDto, AlertRuleEnabledDto, DeleteAlertsDto, RuleListQuery, UpdateAlertRuleDto } from './alert-rules.dto';
import { AlertRulesService } from './alert-rules.service';

/** The signed-in account, set by the auth guard. */
type Authed = { user: Actor };

/**
 * «التنبيهات» in three parts, the way the platform splits it: the events that fired, the rules that
 * produce them, and the recent list the map's floating panel reads. Reading is scoped to the vehicles
 * the account was given; writing is admin only, like the rest of the dashboard's settings screens.
 */
@Controller('alerts')
export class AlertsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: AlertRulesService,
    private readonly events: AlertEventsService,
  ) {}

  // ---- events ---------------------------------------------------------------------------------

  @Get('events')
  listEvents(@Req() req: Authed, @Query() query: AlertEventsQuery) {
    return this.events.list(req.user, query);
  }

  @AdminOnly()
  @Delete('events')
  removeEvents(@Req() req: Authed, @Body() dto: DeleteAlertsDto) {
    return this.events.removeMany(req.user, dto.ids);
  }

  // ---- rules ----------------------------------------------------------------------------------

  @Get('rules')
  listRules(@Req() req: Authed, @Query() query: RuleListQuery) {
    return this.rules.list(req.user, query);
  }

  @AdminOnly()
  @Post('rules')
  createRule(@Body() dto: AlertRuleDto) {
    return this.rules.create(dto);
  }

  @AdminOnly()
  @Patch('rules/:id')
  updateRule(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAlertRuleDto) {
    return this.rules.update(id, dto);
  }

  /** The green «فعال» switch, on its own, so a toggle never rewrites the whole rule. */
  @AdminOnly()
  @Patch('rules/:id/enabled')
  setRuleEnabled(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AlertRuleEnabledDto) {
    return this.rules.setEnabled(id, dto.enabled);
  }

  @AdminOnly()
  @Delete('rules/:id')
  @HttpCode(204)
  async removeRule(@Param('id', ParseUUIDPipe) id: string) {
    await this.rules.remove(id);
  }

  // ---- the map's floating list ----------------------------------------------------------------

  /**
   * The newest events, for the panel over the map and the vehicle card's alert list. There is no
   * read state: the platform's alerts screen has none, so an event is simply an event.
   */
  @Get()
  async list(@Req() req: Authed, @Query('vehicleId') vehicleId?: string, @Query('type') type?: string) {
    const scope = await vehicleScope(this.prisma, req.user);
    const vehicleIds = scopedVehicleIds(scope, vehicleId ? [vehicleId] : []);
    const rows = await this.prisma.alert.findMany({
      where: {
        ...(vehicleIds === null ? {} : { vehicleId: { in: vehicleIds } }),
        ...(type ? { type: type as never } : {}),
      },
      include: {
        vehicle: { select: { id: true, name: true, plate: true } },
        rule: { select: { id: true, name: true, color: true, type: true, params: true } },
      },
      orderBy: { occurredAt: 'desc' },
      take: 20,
    });
    // `readAt` stays in the shape for the screens that still read it, and is always null: nothing
    // writes a read state any more.
    return rows.map((row) => ({ ...row, readAt: null }));
  }
}

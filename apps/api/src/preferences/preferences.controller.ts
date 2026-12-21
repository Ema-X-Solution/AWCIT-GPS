import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { VehiclesTableDto, WidgetsDto } from './preferences.dto';
import { PreferencesService } from './preferences.service';

type AuthRequest = { user: { sub: string } };

/** Per-user screen settings: the vehicles table, and the map's widget apps. */
@Controller('preferences')
export class PreferencesController {
  constructor(private readonly preferences: PreferencesService) {}

  @Get('vehicles-table') get(@Req() req: AuthRequest) {
    return this.preferences.getVehiclesTable(req.user.sub);
  }

  @Put('vehicles-table') put(@Req() req: AuthRequest, @Body() dto: VehiclesTableDto) {
    return this.preferences.setVehiclesTable(req.user.sub, dto as Record<string, unknown>);
  }

  @Get('widgets') getWidgets(@Req() req: AuthRequest) {
    return this.preferences.getWidgets(req.user.sub);
  }

  @Put('widgets') putWidgets(@Req() req: AuthRequest, @Body() dto: WidgetsDto) {
    return this.preferences.setWidgets(req.user.sub, dto as Record<string, unknown>);
  }
}

import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { VehiclesTableDto } from './preferences.dto';
import { PreferencesService } from './preferences.service';

type AuthRequest = { user: { sub: string } };

/** Per-user screen settings. The vehicles table is the only one so far. */
@Controller('preferences')
export class PreferencesController {
  constructor(private readonly preferences: PreferencesService) {}

  @Get('vehicles-table') get(@Req() req: AuthRequest) {
    return this.preferences.getVehiclesTable(req.user.sub);
  }

  @Put('vehicles-table') put(@Req() req: AuthRequest, @Body() dto: VehiclesTableDto) {
    return this.preferences.setVehiclesTable(req.user.sub, dto as Record<string, unknown>);
  }
}

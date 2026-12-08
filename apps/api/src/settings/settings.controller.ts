import { Body, Controller, Get, Put } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { UpdateCurrencyDto } from './settings.dto';
import { SettingsService } from './settings.service';

/** Platform-wide settings; the currency the expenses tab shows is the one in use. */
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get() async all() {
    const all = await this.settings.all();
    return { ...all, currency: await this.settings.getCurrency() };
  }

  @Get('currency') async currency() {
    return { currency: await this.settings.getCurrency() };
  }

  @AdminOnly() @Put('currency') updateCurrency(@Body() dto: UpdateCurrencyDto) {
    return this.settings.setCurrency(dto.currency);
  }
}

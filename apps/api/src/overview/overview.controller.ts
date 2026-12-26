import { Controller, Get, Query, Req } from '@nestjs/common';
import { Actor } from '../common/vehicle-scope';
import { APP_TIME_ZONE } from '@awcit/core';
import { OverviewService } from './overview.service';

/** The signed-in account, set by the auth guard. */
type Authed = { user: Actor };

/**
 * The zone a card's day, week or month is measured in: the platform's own.
 *
 * It used to be whatever the browser asked for, so the summary's "today" started at the reader's
 * midnight. A day on this platform is a Riyadh day, decided here.
 */
function zone(_requested?: string): string {
  return APP_TIME_ZONE;
}

/**
 * The summary screen. One card per call, so a card's own period filter refetches that card alone:
 * `GET /overview?card=device_distance&period=week&tz=Asia/Riyadh`.
 *
 * Reading is every signed-in account's, and the vehicle counts are taken inside the account's own
 * scope, so a customer's summary counts their cars and nobody else's.
 */
@Controller('overview')
export class OverviewController {
  constructor(private readonly overview: OverviewService) {}

  @Get()
  card(@Req() req: Authed, @Query('card') card: string, @Query('period') period?: string, @Query('tz') tz?: string) {
    return this.overview.card(card, period, req.user, zone(tz));
  }
}

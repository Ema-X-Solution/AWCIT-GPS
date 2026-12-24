import { Controller, Get, Query, Req } from '@nestjs/common';
import { Actor } from '../common/vehicle-scope';
import { OverviewService } from './overview.service';

/** The signed-in account, set by the auth guard. */
type Authed = { user: Actor };

/** A time zone name the screen sent, or UTC when it is missing or not one. */
function zone(value: string | undefined): string {
  if (!value) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return 'UTC';
  }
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

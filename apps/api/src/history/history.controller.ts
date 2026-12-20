import { BadRequestException, Controller, Get, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import { Actor } from '../common/vehicle-scope';
import { HistoryService, MAX_RANGE_DAYS } from './history.service';

type Authed = { user: Actor };

const DEFAULT_STOP_SEC = 180; // three minutes, the platform's own default
const MIN_STOP_SEC = 5;
const MAX_STOP_SEC = 5 * 60 * 60; // five hours, the longest option the screen offers

function isoDate(value: string | undefined, name: string): Date {
  if (!value) throw new BadRequestException(`${name} is required`);
  const d = new Date(value);
  if (isNaN(d.getTime())) throw new BadRequestException(`${name} must be an ISO date`);
  return d;
}

/** A whole number of seconds inside the range the screen offers. */
function stopSeconds(value: string | undefined): number {
  if (value === undefined || value === '') return DEFAULT_STOP_SEC;
  const n = Number(value);
  if (!Number.isInteger(n) || n < MIN_STOP_SEC || n > MAX_STOP_SEC) {
    throw new BadRequestException(`stopSec must be a whole number of seconds between ${MIN_STOP_SEC} and ${MAX_STOP_SEC}`);
  }
  return n;
}

@Controller('vehicles/:id')
export class HistoryController {
  constructor(private readonly history: HistoryService) {}

  /**
   * The day as records: the first fix, every driving and parking stretch, the last fix, plus the route
   * and the day's totals. Read-only, computed from the stored positions, nothing written.
   */
  @Get('history')
  async day(
    @Req() req: Authed,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('stopSec') stopSec?: string,
    @Query('invalid') invalid?: string,
  ) {
    const f = isoDate(from, 'from');
    const t = isoDate(to, 'to');
    if (t < f) throw new BadRequestException('to must not be before from');
    if (t.getTime() - f.getTime() > MAX_RANGE_DAYS * 24 * 60 * 60 * 1000) {
      throw new BadRequestException(`the range must not be longer than ${MAX_RANGE_DAYS} days`);
    }
    return this.history.history(req.user, id, {
      from: f,
      to: t,
      stopSec: stopSeconds(stopSec),
      includeInvalid: invalid === '1' || invalid === 'true',
    });
  }
}

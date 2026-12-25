import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { Actor } from '../common/vehicle-scope';
import { CommandsQuery, CreateScheduleDto, SendCommandDto, SchedulesQuery } from './commands.dto';
import { CommandsService } from './commands.service';
import { SchedulesService } from './schedules.service';

type Authed = { user: Actor };

/**
 * «إرسال الأوامر»: the log reads like the rest of the fleet screens, and sending is the
 * administrator's - the same split the devices screen uses, because a command reaches a device.
 *
 * The controller parses and delegates. The queue, the statuses and the gateway call are the service's.
 */
@Controller('commands')
export class CommandsController {
  constructor(
    private readonly service: CommandsService,
    private readonly schedules: SchedulesService,
  ) {}

  @Get()
  async list(@Req() req: Authed, @Query() query: CommandsQuery) {
    // Best effort: a gateway that cannot be reached must not stop the log from opening.
    await this.service.refreshQueued().catch(() => undefined);
    return this.service.list(req.user, query);
  }

  @AdminOnly()
  @Post()
  send(@Body() dto: SendCommandDto, @Req() req: Authed) {
    return this.service.send(dto, req.user);
  }

  /**
   * «إضافة الجدول الزمني»: a command saved with a time. Reading the table is the same right as reading
   * the log; writing one is the administrator's, because it sends to a device without anyone watching.
   */
  @Get('schedules')
  listSchedules(@Req() req: Authed, @Query() query: SchedulesQuery) {
    return this.schedules.list(req.user, query);
  }

  @AdminOnly()
  @Post('schedules')
  createSchedule(@Body() dto: CreateScheduleDto, @Req() req: Authed) {
    return this.schedules.create(dto, req.user);
  }

  @AdminOnly()
  @Delete('schedules/:id')
  cancelSchedule(@Param('id', ParseUUIDPipe) id: string) {
    return this.schedules.cancel(id);
  }
}

import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { Actor } from '../common/vehicle-scope';
import { CommandsQuery, SendCommandDto } from './commands.dto';
import { CommandsService } from './commands.service';

type Authed = { user: Actor };

/**
 * «إرسال الأوامر»: the log reads like the rest of the fleet screens, and sending is the
 * administrator's - the same split the devices screen uses, because a command reaches a device.
 *
 * The controller parses and delegates. The queue, the statuses and the gateway call are the service's.
 */
@Controller('commands')
export class CommandsController {
  constructor(private readonly service: CommandsService) {}

  @Get()
  async list(@Query() query: CommandsQuery) {
    // Best effort: a gateway that cannot be reached must not stop the log from opening.
    await this.service.refreshQueued().catch(() => undefined);
    return this.service.list(query);
  }

  @AdminOnly()
  @Post()
  send(@Body() dto: SendCommandDto, @Req() req: Authed) {
    return this.service.send(dto, req.user);
  }
}

import { Body, Controller, Delete, Get, Headers, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { PushSubscriptionsService } from './push-subscriptions.service';
import { PushService } from './push.service';
import { RegisterSubscriptionDto } from './push.dto';

type AuthRequest = { user: { sub: string } };

/** Notifications: what the browser needs to subscribe, and the subscriptions it then registers. */
@Controller('push')
export class PushController {
  constructor(
    private readonly push: PushService,
    private readonly subscriptions: PushSubscriptionsService,
  ) {}

  /**
   * The feature's own switch, read by the browser before it asks anyone for permission.
   *
   * An unconfigured deployment answers `{enabled: false}` and the screens then show nothing at all:
   * that is how "behaves exactly as today" is kept true without the web build knowing anything about
   * the deployment.
   */
  @Get('config') config() {
    return this.push.config();
  }

  @Get('subscriptions') list(@Req() req: AuthRequest) {
    return this.subscriptions.list(req.user.sub);
  }

  @Post('subscriptions') register(
    @Req() req: AuthRequest,
    @Headers('user-agent') userAgent: string | undefined,
    @Body() dto: RegisterSubscriptionDto,
  ) {
    return this.subscriptions.register(req.user.sub, dto, userAgent);
  }

  @Delete('subscriptions/:id') disable(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.subscriptions.disable(req.user.sub, id);
  }
}

import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { FcmClient } from './fcm.client';
import { PushAlertsListener } from './push-alerts.listener';
import { PushController } from './push.controller';
import { PushSubscriptionsService } from './push-subscriptions.service';
import { PushService } from './push.service';
import { WebPushClient } from './web-push.client';

/**
 * Notifications. The listener that turns an alert into a push lives here, and it needs the same
 * Postgres notification channel the sockets read, so this module imports the realtime one and the
 * realtime one knows nothing about push.
 */
@Module({
  imports: [RealtimeModule],
  controllers: [PushController],
  providers: [PushService, PushSubscriptionsService, WebPushClient, FcmClient, PushAlertsListener],
  exports: [PushService],
})
export class PushModule {}

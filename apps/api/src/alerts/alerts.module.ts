import { Module } from '@nestjs/common';
import { AlertsController } from './alerts.controller';
import { AlertEventsService } from './alerts-events.service';
import { AlertRulesService } from './alert-rules.service';

@Module({
  controllers: [AlertsController],
  providers: [AlertRulesService, AlertEventsService],
  exports: [AlertRulesService],
})
export class AlertsModule {}

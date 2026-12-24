import { Module } from '@nestjs/common';
import { CommandsController } from './commands.controller';
import { GprsTemplatesController } from './gprs-templates.controller';
import { GprsTemplatesService } from './gprs-templates.service';
import { CommandsService } from './commands.service';
import { SchedulesService } from './schedules.service';
import { TraccarCommandClient } from './traccar-command.client';

@Module({
  providers: [CommandsService, TraccarCommandClient, GprsTemplatesService, SchedulesService],
  // The realtime gateway links a device's answer to the command it answers.
  exports: [CommandsService],
  controllers: [CommandsController, GprsTemplatesController],
})
export class CommandsModule {}

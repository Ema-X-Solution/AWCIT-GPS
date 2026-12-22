import { Module } from '@nestjs/common';
import { CommandsController } from './commands.controller';
import { CommandsService } from './commands.service';
import { TraccarCommandClient } from './traccar-command.client';

@Module({
  providers: [CommandsService, TraccarCommandClient],
  controllers: [CommandsController],
})
export class CommandsModule {}

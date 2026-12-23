import { Module } from '@nestjs/common';
import { CommandsModule } from '../commands/commands.module';
import { VehiclesModule } from '../vehicles/vehicles.module';
import { PgListener } from './pg-listener.service';
import { RealtimeGateway } from './realtime.gateway';

@Module({ imports: [VehiclesModule, CommandsModule], providers: [PgListener, RealtimeGateway] })
export class RealtimeModule {}

import { Module } from '@nestjs/common';
import { CommandsModule } from '../commands/commands.module';
import { VehiclesModule } from '../vehicles/vehicles.module';
import { PgListener } from './pg-listener.service';
import { RealtimeGateway } from './realtime.gateway';

// `PgListener` is exported because the push listener hangs off the same notifications the sockets
// do; nothing else outside this module reads the channel directly.
@Module({ imports: [VehiclesModule, CommandsModule], providers: [PgListener, RealtimeGateway], exports: [PgListener] })
export class RealtimeModule {}

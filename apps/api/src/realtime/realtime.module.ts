import { Module } from '@nestjs/common';
import { VehiclesModule } from '../vehicles/vehicles.module';
import { PgListener } from './pg-listener.service';
import { RealtimeGateway } from './realtime.gateway';

@Module({ imports: [VehiclesModule], providers: [PgListener, RealtimeGateway] })
export class RealtimeModule {}

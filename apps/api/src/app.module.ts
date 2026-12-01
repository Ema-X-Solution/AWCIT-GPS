import { Module } from '@nestjs/common';
import { AlertsModule } from './alerts/alerts.module';
import { AuthModule } from './auth/auth.module';
import { PrismaModule } from './common/prisma.module';
import { DevicesModule } from './devices/devices.module';
import { GeofencesModule } from './geofences/geofences.module';
import { HealthController } from './health.controller';
import { PositionsModule } from './positions/positions.module';
import { RealtimeModule } from './realtime/realtime.module';
import { VehiclesModule } from './vehicles/vehicles.module';

@Module({
  imports: [PrismaModule, AuthModule, VehiclesModule, DevicesModule, PositionsModule, AlertsModule, GeofencesModule, RealtimeModule],
  controllers: [HealthController],
})
export class AppModule {}

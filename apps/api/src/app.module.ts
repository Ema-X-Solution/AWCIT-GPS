import { Module } from '@nestjs/common';
import { AlertsModule } from './alerts/alerts.module';
import { AuthModule } from './auth/auth.module';
import { CamerasModule } from './cameras/cameras.module';
import { PrismaModule } from './common/prisma.module';
import { DevicesModule } from './devices/devices.module';
import { ExpensesModule } from './expenses/expenses.module';
import { GeofencesModule } from './geofences/geofences.module';
import { GroupsModule } from './groups/groups.module';
import { HealthController } from './health.controller';
import { PositionsModule } from './positions/positions.module';
import { PreferencesModule } from './preferences/preferences.module';
import { RealtimeModule } from './realtime/realtime.module';
import { SensorsModule } from './sensors/sensors.module';
import { ServicesModule } from './services/services.module';
import { SettingsModule } from './settings/settings.module';
import { VehiclesModule } from './vehicles/vehicles.module';

@Module({
  imports: [
    PrismaModule, AuthModule, VehiclesModule, DevicesModule, PositionsModule, AlertsModule,
    GeofencesModule, PreferencesModule, ServicesModule, SensorsModule, ExpensesModule, SettingsModule,
    CamerasModule, RealtimeModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}

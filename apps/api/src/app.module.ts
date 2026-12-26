import { APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { PrismaErrorInterceptor } from './common/prisma-error.interceptor';
import { StorableTextPipe } from './common/storable-text.pipe';
import { Module } from '@nestjs/common';
import { AlertsModule } from './alerts/alerts.module';
import { AuthModule } from './auth/auth.module';
import { PrismaModule } from './common/prisma.module';
import { CommandsModule } from './commands/commands.module';
import { DevicesModule } from './devices/devices.module';
import { DriversModule } from './drivers/drivers.module';
import { GeofencesModule } from './geofences/geofences.module';
import { TasksModule } from './tasks/tasks.module';
import { GroupsModule } from './groups/groups.module';
import { HealthController } from './health.controller';
import { HistoryModule } from './history/history.module';
import { MapLayersModule } from './maplayers/maplayers.module';
import { MapModule } from './map/map.module';
import { PositionsModule } from './positions/positions.module';
import { PushModule } from './push/push.module';
import { PreferencesModule } from './preferences/preferences.module';
import { RealtimeModule } from './realtime/realtime.module';
import { ReportsModule } from './reports/reports.module';
import { OverviewModule } from './overview/overview.module';
import { SharesModule } from './shares/shares.module';
import { UsersModule } from './users/users.module';
import { VehiclesModule } from './vehicles/vehicles.module';

@Module({
  imports: [PrismaModule, AuthModule, VehiclesModule, DevicesModule, CommandsModule, DriversModule, PositionsModule, AlertsModule, GeofencesModule, PreferencesModule, RealtimeModule, UsersModule, SharesModule, MapLayersModule, MapModule, ReportsModule, HistoryModule, TasksModule, OverviewModule, PushModule],
  controllers: [HealthController],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: PrismaErrorInterceptor },
    { provide: APP_PIPE, useClass: StorableTextPipe },
  ],
})
export class AppModule {}

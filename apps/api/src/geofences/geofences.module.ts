import { Module } from '@nestjs/common';
import { GeofencesController } from './geofences.controller';
import { GeofenceGroupsService } from './geofence-groups.service';

@Module({
  controllers: [GeofencesController],
  providers: [GeofenceGroupsService],
})
export class GeofencesModule {}

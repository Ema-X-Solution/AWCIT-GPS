import { Module } from '@nestjs/common';
import { VehicleGroupsService } from './groups.service';

@Module({ providers: [VehicleGroupsService], exports: [VehicleGroupsService] })
export class GroupsModule {}

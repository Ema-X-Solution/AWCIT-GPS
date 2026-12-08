import { Module } from '@nestjs/common';
import { VehicleSensorsController } from './vehicle-sensors.controller';
import { VehicleSensorsService } from './vehicle-sensors.service';

@Module({ controllers: [VehicleSensorsController], providers: [VehicleSensorsService] })
export class SensorsModule {}

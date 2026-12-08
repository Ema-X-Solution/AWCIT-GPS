import { Module } from '@nestjs/common';
import { CameraModelsController } from './camera-models.controller';
import { VehicleCamerasController } from './vehicle-cameras.controller';
import { VehicleCamerasService } from './vehicle-cameras.service';

@Module({
  controllers: [VehicleCamerasController, CameraModelsController],
  providers: [VehicleCamerasService],
})
export class CamerasModule {}

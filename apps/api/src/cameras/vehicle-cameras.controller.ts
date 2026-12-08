import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { CreateVehicleCameraDto, UpdateVehicleCameraDto, VehicleCamerasQuery } from './cameras.dto';
import { VehicleCamerasService } from './vehicle-cameras.service';

/** The "cameras" tab of the vehicle dialog: which cameras are on the vehicle. */
@Controller('vehicles/:id/cameras')
export class VehicleCamerasController {
  constructor(private readonly cameras: VehicleCamerasService) {}

  @Get() list(@Param('id', ParseUUIDPipe) id: string, @Query() query: VehicleCamerasQuery) {
    return this.cameras.listForVehicle(id, query);
  }

  @AdminOnly() @Post() add(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateVehicleCameraDto) {
    return this.cameras.add(id, dto);
  }

  @AdminOnly() @Patch(':cameraId')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('cameraId', ParseUUIDPipe) cameraId: string,
    @Body() dto: UpdateVehicleCameraDto,
  ) {
    return this.cameras.update(id, cameraId, dto);
  }

  @AdminOnly() @Delete(':cameraId') @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string, @Param('cameraId', ParseUUIDPipe) cameraId: string) {
    await this.cameras.remove(id, cameraId);
  }
}

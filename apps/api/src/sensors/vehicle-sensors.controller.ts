import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { CreateVehicleSensorDto, UpdateVehicleSensorDto, VehicleSensorsQuery } from './sensors.dto';
import { VehicleSensorsService } from './vehicle-sensors.service';

/** The "sensors" tab: the sensor definitions a vehicle carries. */
@Controller('vehicles/:id/sensors')
export class VehicleSensorsController {
  constructor(private readonly sensors: VehicleSensorsService) {}

  @Get() list(@Param('id', ParseUUIDPipe) id: string, @Query() query: VehicleSensorsQuery) {
    return this.sensors.list(id, query);
  }

  @AdminOnly() @Post() create(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateVehicleSensorDto) {
    return this.sensors.create(id, dto);
  }

  @AdminOnly() @Patch(':sensorId')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('sensorId', ParseUUIDPipe) sensorId: string,
    @Body() dto: UpdateVehicleSensorDto,
  ) {
    return this.sensors.update(id, sensorId, dto);
  }

  @AdminOnly() @Delete(':sensorId') @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string, @Param('sensorId', ParseUUIDPipe) sensorId: string) {
    await this.sensors.remove(id, sensorId);
  }
}

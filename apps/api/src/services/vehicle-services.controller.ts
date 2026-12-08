import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { CreateVehicleServiceDto, UpdateVehicleServiceDto, VehicleServicesQuery } from './services.dto';
import { VehicleServicesService } from './vehicle-services.service';

/** The "maintenance" tab of the vehicle dialog: the services and when each runs out. */
@Controller('vehicles/:id/services')
export class VehicleServicesController {
  constructor(private readonly services: VehicleServicesService) {}

  @Get() list(@Param('id', ParseUUIDPipe) id: string, @Query() query: VehicleServicesQuery) {
    return this.services.list(id, query);
  }

  @AdminOnly() @Post() create(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateVehicleServiceDto) {
    return this.services.create(id, dto);
  }

  @AdminOnly() @Patch(':serviceId')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('serviceId', ParseUUIDPipe) serviceId: string,
    @Body() dto: UpdateVehicleServiceDto,
  ) {
    return this.services.update(id, serviceId, dto);
  }

  @AdminOnly() @Delete(':serviceId') @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string, @Param('serviceId', ParseUUIDPipe) serviceId: string) {
    await this.services.remove(id, serviceId);
  }
}

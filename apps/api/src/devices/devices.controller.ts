import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { Actor } from '../common/vehicle-scope';
import { ActivateVehicleDto, CreateDeviceDto, UpdateDeviceDto } from './devices.dto';
import { ListDevicesQuery } from './devices.query';
import { DevicesService } from './devices.service';
import { CapacityService } from './capacity.service';

type Authed = { user: Actor };

@AdminOnly()
@Controller('devices')
export class DevicesController {
  constructor(
    private readonly service: DevicesService,
    private readonly capacity: CapacityService,
  ) {}

  /**
   * The devices the caller asks for, and only the ones its account may see.
   *
   * The query string is the request: an IMEI or a vehicle narrows it, and a page bounds it. Without
   * either, the answer is still the account's own devices - never the fleet, and never another
   * account's rows. The scope itself is the service's to work out; a controller does no database work.
   */
  @Get()
  list(@Req() req: Authed, @Query() query: ListDevicesQuery) {
    return this.service.list(query, req.user);
  }

  @Post() create(@Body() dto: CreateDeviceDto) {
    return this.service.create(dto);
  }

  /**
   * The activation panel's one button: a vehicle that has no device gets one, linked, with its APN
   * preparation, in a single transaction.
   *
   * Declared before `:id/...` so a literal path is never read as an id.
   */
  @Post('activate')
  activate(@Body() dto: ActivateVehicleDto, @Req() req: Authed) {
    return this.service.activateVehicle(dto, req.user);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDeviceDto) {
    return this.service.update(id, dto);
  }

  /**
   * How full the account's device allowance is: devices held here against Traccar's own limit.
   *
   * Declared before `:id/...` routes so a literal path is never read as an id.
   */
  @Get('capacity')
  capacityReading() {
    return this.capacity.read();
  }

  /** The two firsts the activation screen waits for: any record, and a record with a valid fix. */
  @Get(':id/first-contact')
  firstContact(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.firstContact(id);
  }

  /** 204: a delete has nothing to return, and the deleted row carries the encrypted APN password. */
  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }

}

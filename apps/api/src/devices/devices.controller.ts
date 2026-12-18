import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { CreateDeviceDto, UpdateDeviceDto } from './devices.dto';
import { DevicesService } from './devices.service';
import { CapacityService } from './capacity.service';

@AdminOnly()
@Controller('devices')
export class DevicesController {
  constructor(
    private readonly service: DevicesService,
    private readonly capacity: CapacityService,
  ) {}

  @Get() list() {
    return this.service.list();
  }

  @Post() create(@Body() dto: CreateDeviceDto) {
    return this.service.create(dto);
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

import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { CreateDeviceDto, UpdateDeviceDto } from './devices.dto';
import { DevicesService } from './devices.service';

@AdminOnly()
@Controller('devices')
export class DevicesController {
  constructor(private readonly service: DevicesService) {}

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

  /** The two firsts the activation screen waits for: any record, and a record with a valid fix. */
  @Get(':id/first-contact')
  firstContact(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.firstContact(id);
  }

  @Delete(':id') remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }
}

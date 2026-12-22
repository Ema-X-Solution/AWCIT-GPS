import { Body, Controller, Post, Req } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { Actor } from '../common/vehicle-scope';
import { CreateDeviceConfigDto } from './device-config.dto';
import { DeviceConfigService } from './device-config.service';

/**
 * Preparing a device: one request with the device, the APN configuration and the APN's three fields.
 *
 * A missing device or configuration answers 422 with the field it belongs to, which is what the panel
 * marks in red under that field; a device that does not exist is a 404 and never a registration.
 */
@AdminOnly()
@Controller('device-configs')
export class DeviceConfigController {
  constructor(private readonly service: DeviceConfigService) {}

  @Post()
  create(@Body() dto: CreateDeviceConfigDto, @Req() req: { user?: Actor }) {
    return this.service.create(dto, req.user);
  }
}

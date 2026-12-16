import { DevicesService } from './devices.service';
import { Module } from '@nestjs/common';
import { DeviceCatalogController } from './device-catalog.controller';
import { DeviceCatalogService } from './device-catalog.service';
import { DevicesController } from './devices.controller';
import { ProtocolsController } from './protocols.controller';

@Module({
  providers: [DevicesService, DeviceCatalogService],
  controllers: [DevicesController, ProtocolsController, DeviceCatalogController],
})
export class DevicesModule {}

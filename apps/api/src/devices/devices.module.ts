import { DevicesService } from './devices.service';
import { Module } from '@nestjs/common';
import { DeviceCatalogController } from './device-catalog.controller';
import { DeviceCatalogService } from './device-catalog.service';
import { DevicesController } from './devices.controller';
import { ProtocolsController } from './protocols.controller';
import { ProtocolActivationController } from './protocol-activation.controller';
import { ProtocolActivationService } from './protocol-activation.service';
import { ProtocolStatusReader } from './protocol-status.service';
import { ListenerProbe } from './listener-probe';
import { CapacityService } from './capacity.service';

@Module({
  providers: [DevicesService, DeviceCatalogService, ProtocolActivationService, ProtocolStatusReader, ListenerProbe, CapacityService],
  exports: [ProtocolStatusReader],
  controllers: [DevicesController, ProtocolsController, DeviceCatalogController, ProtocolActivationController],
})
export class DevicesModule {}

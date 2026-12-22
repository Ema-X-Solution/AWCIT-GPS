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
import { DeviceConfigController } from './device-config.controller';
import { DeviceConfigService } from './device-config.service';

@Module({
  providers: [DevicesService, DeviceCatalogService, ProtocolActivationService, ProtocolStatusReader, ListenerProbe, CapacityService, DeviceConfigService],
  exports: [ProtocolStatusReader],
  controllers: [DevicesController, ProtocolsController, DeviceCatalogController, ProtocolActivationController, DeviceConfigController],
})
export class DevicesModule {}

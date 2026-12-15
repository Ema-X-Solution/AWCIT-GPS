import { DevicesService } from './devices.service';
import { Module } from '@nestjs/common';
import { DevicesController } from './devices.controller';
import { ProtocolsController } from './protocols.controller';

@Module({ providers: [DevicesService], controllers: [DevicesController, ProtocolsController] })
export class DevicesModule {}

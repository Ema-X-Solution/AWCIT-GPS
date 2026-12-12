import { DevicesService } from './devices.service';
import { Module } from '@nestjs/common';
import { DevicesController } from './devices.controller';

@Module({ providers: [DevicesService], controllers: [DevicesController] })
export class DevicesModule {}

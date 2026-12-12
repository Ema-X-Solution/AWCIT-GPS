import { MapLayersService } from './maplayers.service';
import { Module } from '@nestjs/common';
import { MapLayersController } from './maplayers.controller';

@Module({ providers: [MapLayersService], controllers: [MapLayersController] })
export class MapLayersModule {}

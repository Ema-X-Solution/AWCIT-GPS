import { Module } from '@nestjs/common';
import { MapLayersController } from './maplayers.controller';

@Module({ controllers: [MapLayersController] })
export class MapLayersModule {}

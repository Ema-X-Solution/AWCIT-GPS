import { Module } from '@nestjs/common';
import { DeviceRepo } from './persistence/device-repo.service';
import { Notifier } from './persistence/notifier.service';
import { PositionWriter } from './persistence/position-writer.service';
import { PrismaService } from './persistence/prisma.service';
import { RawPackets } from './persistence/raw-packet.service';
import { VehicleState } from './persistence/vehicle-state.service';
import { Geocoder } from './geocode/geocoder.service';
import { FrameHandler } from './processing/frame-handler.service';
import { AlertPublisher } from './processing/alert-publisher.service';
import { TripStore } from './processing/trip-store.service';
import { VehicleProcessor } from './processing/vehicle-processor.service';
import { Maintenance } from './processing/maintenance.service';
import { TcpListener } from './tcp/tcp-listener.service';

@Module({
  providers: [PrismaService, DeviceRepo, PositionWriter, VehicleState, Geocoder, Notifier, RawPackets, FrameHandler, VehicleProcessor, TripStore, AlertPublisher, Maintenance, TcpListener],
})
export class AppModule {}

import { SharesService } from './shares.service';
import { Module } from '@nestjs/common';
import { SharesController } from './shares.controller';
import { AuthModule } from '../auth/auth.module';
import { VehiclesModule } from '../vehicles/vehicles.module';

// AuthModule brings the JwtModule that signs the one-minute socket ticket a share link opens with;
// VehiclesModule brings the vehicle read the public card is built from, so the share shows exactly
// what the dashboard shows.
@Module({ imports: [AuthModule, VehiclesModule], providers: [SharesService], controllers: [SharesController] })
export class SharesModule {}

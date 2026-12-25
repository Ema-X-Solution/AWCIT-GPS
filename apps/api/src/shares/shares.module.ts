import { SharesService } from './shares.service';
import { Module } from '@nestjs/common';
import { SharesController } from './shares.controller';
import { AuthModule } from '../auth/auth.module';

// AuthModule brings the JwtModule that signs the one-minute socket ticket a share link opens with.
@Module({ imports: [AuthModule], providers: [SharesService], controllers: [SharesController] })
export class SharesModule {}

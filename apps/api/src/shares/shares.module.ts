import { SharesService } from './shares.service';
import { Module } from '@nestjs/common';
import { SharesController } from './shares.controller';

@Module({ providers: [SharesService], controllers: [SharesController] })
export class SharesModule {}

import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { apiConfig } from '../config/api.config';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { Mailer } from '../common/mailer.service';

@Global()
@Module({
  imports: [JwtModule.register({ secret: apiConfig.jwtSecret, signOptions: { expiresIn: apiConfig.jwtExpiresIn } })],
  controllers: [AuthController],
  providers: [AuthService, Mailer, { provide: APP_GUARD, useClass: AuthGuard }],
  exports: [JwtModule, AuthService, Mailer],
})
export class AuthModule {}

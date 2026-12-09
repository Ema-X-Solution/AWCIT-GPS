import { Body, Controller, Get, HttpException, HttpStatus, Post, Req } from '@nestjs/common';
import { IsEmail, IsString, MinLength } from 'class-validator';
import { Public } from './auth.guard';
import { AuthService } from './auth.service';
import { LoginThrottle } from './login-throttle';

class LoginDto {
  @IsEmail() email!: string;
  @IsString() @MinLength(1) password!: string;
}

/** The bits of the request the controller reads; keeps the api free of express types. */
type RequestInfo = { user: { sub: string }; ip?: string; socket?: { remoteAddress?: string } };

@Controller('auth')
export class AuthController {
  private readonly throttle = new LoginThrottle();

  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: RequestInfo) {
    const key = `${req.ip ?? req.socket?.remoteAddress ?? 'unknown'}|${dto.email.trim().toLowerCase()}`;
    const wait = this.throttle.blocked(key);
    if (wait > 0) {
      throw new HttpException(`Too many failed sign-ins. Try again in ${wait} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    try {
      const result = await this.auth.login(dto.email, dto.password);
      this.throttle.clear(key);
      return result;
    } catch (err) {
      this.throttle.fail(key);
      throw err;
    }
  }

  @Get('me')
  me(@Req() req: RequestInfo) { return this.auth.me(req.user.sub); }

  /** A one-use ticket for the live socket, so the session token never travels in a URL. */
  @Get('ws-ticket')
  wsTicket(@Req() req: RequestInfo) { return this.auth.wsTicket(req.user.sub); }
}

import { Body, Controller, Get, HttpException, HttpStatus, Post, Req, Res } from '@nestjs/common';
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

/** The one thing the controller needs from the response: setting a header. */
type HeaderWriter = { setHeader(name: string, value: string | string[]): void };

/** How long the cookie lives. The token inside it expires at the same moment. */
const SESSION_SECONDS = 12 * 60 * 60;

/**
 * The session travels in an HttpOnly cookie, so a script on the page cannot read it, and in a
 * SameSite=Lax cookie, so another site cannot spend it. The readable `awcit_role` and
 * `awcit_signed_in` cookies carry nothing secret: the screens use them to draw the right buttons.
 */
function sessionCookies(token: string, role: string): string[] {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  const base = `Path=/; Max-Age=${SESSION_SECONDS}; SameSite=Lax${secure}`;
  return [
    `awcit_session=${token}; HttpOnly; ${base}`,
    `awcit_role=${role}; ${base}`,
    `awcit_signed_in=1; ${base}`,
  ];
}

function clearedCookies(): string[] {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  const base = `Path=/; Max-Age=0; SameSite=Lax${secure}`;
  return [`awcit_session=; HttpOnly; ${base}`, `awcit_role=; ${base}`, `awcit_signed_in=; ${base}`];
}

@Controller('auth')
export class AuthController {
  private readonly throttle = new LoginThrottle();

  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: RequestInfo, @Res({ passthrough: true }) res: HeaderWriter) {
    const key = `${req.ip ?? req.socket?.remoteAddress ?? 'unknown'}|${dto.email.trim().toLowerCase()}`;
    // Counted before the password is checked, so attempts sent together cannot all pass the limit.
    const wait = this.throttle.take(key);
    if (wait > 0) {
      throw new HttpException(`Too many failed sign-ins. Try again in ${wait} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const result = await this.auth.login(dto.email, dto.password);
    this.throttle.clear(key);
    res.setHeader('Set-Cookie', sessionCookies(result.token, result.user.role));
    return result;
  }

  @Get('me')
  me(@Req() req: RequestInfo) { return this.auth.me(req.user.sub); }

  /** Always answers: signing out has to work even when the session has already expired. */
  @Public()
  @Post('logout')
  logout(@Res({ passthrough: true }) res: HeaderWriter) {
    res.setHeader('Set-Cookie', clearedCookies());
    return { ok: true };
  }

  /** A one-use ticket for the live socket, so the session token never travels in a URL. */
  @Get('ws-ticket')
  wsTicket(@Req() req: RequestInfo) { return this.auth.wsTicket(req.user.sub); }
}

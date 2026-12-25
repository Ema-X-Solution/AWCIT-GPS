import { Body, Controller, Get, HttpCode, HttpException, HttpStatus, Logger, Post, Req, Res } from '@nestjs/common';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import { Public, requestToken } from './auth.guard';
import { AuthService } from './auth.service';
import { LoginThrottle } from './login-throttle';
import { SessionRef } from './session';

class LoginDto {
  @IsEmail() email!: string;
  @IsString() @MinLength(1) password!: string;
}

class ForgotPasswordDto {
  @IsEmail() email!: string;
}

class ResetPasswordDto {
  @IsString() @MinLength(10) @MaxLength(200) token!: string;
  @IsString() @MinLength(8) @MaxLength(200) newPassword!: string;
}

class ChangePasswordDto {
  @IsString() @MinLength(1) @MaxLength(200) currentPassword!: string;
  @IsString() @MinLength(8) @MaxLength(200) newPassword!: string;
}

/** The bits of the request the controller reads; keeps the api free of express types. */
type RequestInfo = { user: { sub: string }; session?: SessionRef; headers: { authorization?: string; cookie?: string }; ip?: string; socket?: { remoteAddress?: string } };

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
  private readonly log = new Logger(AuthController.name);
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
    // The account only: the token travels in the HttpOnly cookie and nowhere a script (or a log
    // of response bodies) can read it. The web client never read it from the body.
    return { user: result.user };
  }

  /**
   * Password recovery by email. Always the same answer, account or not, so it cannot enumerate
   * addresses; attempts are limited the way sign-ins are.
   */
  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: RequestInfo) {
    const key = `forgot|${req.ip ?? req.socket?.remoteAddress ?? 'unknown'}|${dto.email.trim().toLowerCase()}`;
    const wait = this.throttle.take(key);
    if (wait > 0) {
      throw new HttpException(`Too many attempts. Try again in ${wait} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    await this.auth.requestPasswordReset(dto.email);
    return { ok: true };
  }

  /** The link from the email, spent here. Every session of the account ends with the change. */
  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  async resetPassword(@Body() dto: ResetPasswordDto, @Req() req: RequestInfo) {
    const key = `reset|${req.ip ?? req.socket?.remoteAddress ?? 'unknown'}`;
    const wait = this.throttle.take(key);
    if (wait > 0) {
      throw new HttpException(`Too many attempts. Try again in ${wait} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    await this.auth.resetPasswordWithToken(dto.token, dto.newPassword);
    this.throttle.clear(key);
    return { ok: true };
  }

  @Get('me')
  me(@Req() req: RequestInfo) { return this.auth.me(req.user.sub); }

  /** Always answers: signing out has to work even when the session has already expired. */
  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Req() req: RequestInfo, @Res({ passthrough: true }) res: HeaderWriter) {
    // The cookies go first: they are cleared even if the database cannot record the rest.
    res.setHeader('Set-Cookie', clearedCookies());
    const { token } = requestToken(req.headers);
    // Signing out is the browser's cookies going away, and they already have. Recording the end in
    // the database is the second half: if that half fails, the session is still over for this browser,
    // so the answer stays a plain success instead of a 500 the screen would show as a failed sign-out.
    if (token) {
      try {
        await this.auth.endSession(token);
      } catch (error) {
        // The token is still valid elsewhere until it expires, so the operator has to be able to see it.
        this.log.error(`a sign-out was not recorded: ${(error as Error).name}`);
      }
    }
    return { ok: true };
  }

  /** The account's own password. Guesses at the current one are limited the way sign-ins are. */
  @Post('password')
  async changePassword(@Body() dto: ChangePasswordDto, @Req() req: RequestInfo, @Res({ passthrough: true }) res: HeaderWriter) {
    const key = `password|${req.user.sub}`;
    const wait = this.throttle.take(key);
    if (wait > 0) {
      throw new HttpException(`Too many attempts. Try again in ${wait} seconds.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const { token, role } = await this.auth.changePassword(req.user.sub, dto.currentPassword, dto.newPassword);
    this.throttle.clear(key);
    res.setHeader('Set-Cookie', sessionCookies(token, role));
    return { ok: true };
  }

  /** A one-use ticket for the live socket, so the session token never travels in a URL. */
  @Get('ws-ticket')
  wsTicket(@Req() req: RequestInfo) { return this.auth.wsTicket(req.user.sub, req.session); }
}

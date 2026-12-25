import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../common/prisma.service';
import { hashToken, liveAccount, SessionRef } from './session';
import { apiConfig } from '../config/api.config';

export const Public = () => SetMetadata('isPublic', true);
export const AdminOnly = () => SetMetadata('adminOnly', true);

interface TokenPayload { sub: string; role?: string; scope?: string; ver?: number }

/** The session cookie the api sets at sign-in. HttpOnly: page scripts cannot read the token. */
export const SESSION_COOKIE = 'awcit_session';

/** Reads one cookie out of the Cookie header without pulling in a cookie-parser dependency. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key !== name) continue;
    // A value that does not decode is not a session of ours: signed out, not a server error.
    try { return decodeURIComponent(rest.join('=')); } catch { return undefined; }
  }
  return undefined;
}

/** The session token a request carries, and whether the browser sent it on its own. */
export function requestToken(headers: { authorization?: string; cookie?: string }): { token?: string; fromCookie: boolean } {
  if (headers.authorization?.startsWith('Bearer ')) return { token: headers.authorization.slice(7), fromCookie: false };
  const token = readCookie(headers.cookie, SESSION_COOKIE);
  return { token, fromCookie: !!token };
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>('isPublic', targets)) return true;
    const req = ctx.switchToHttp().getRequest();
    const { token, fromCookie } = requestToken(req.headers);
    if (!token) throw new UnauthorizedException();
    // A cookie rides along on any request the browser makes, so a write that carries no bearer has to
    // come from this site. SameSite=Lax already blocks cross-site form posts; this closes the rest.
    if (fromCookie && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin: string | undefined = req.headers.origin;
      if (origin) {
        let host: string | null = null;
        try { host = new URL(origin).host; } catch { host = null; }
        // A named origin covers a deployment whose proxy rewrites Host; the same-host rule is what
        // applies when nothing is named.
        const named = apiConfig.allowedOrigins.some((allowed) => {
          try { return new URL(allowed).host === host; } catch { return allowed === host; }
        });
        if (!named && (!host || host !== req.headers.host)) throw new ForbiddenException('Cross-origin write refused');
      }
    }
    let payload: TokenPayload;
    try {
      payload = await this.jwt.verifyAsync<TokenPayload>(token);
    } catch {
      throw new UnauthorizedException();
    }
    // A scoped token is a ticket for one purpose (the live socket), never a session.
    if (payload.scope) throw new UnauthorizedException();
    // The token proves who signed in; it is not the last word on the account. The user and the role
    // are read on every request, so deleting an account, changing a role or a password, or signing out
    // takes effect at once instead of waiting for the 12-hour token to expire. A token signed before
    // versions existed counts as version 0.
    const session: SessionRef = { userId: payload.sub, version: payload.ver ?? 0, tokenHash: hashToken(token) };
    const user = await liveAccount(this.prisma, session);
    if (!user) throw new UnauthorizedException();
    // The email travels with the request so an audit row can say who made the change in a form a
    // person reads, not only as an id. It is read from the account, never from the token, so a
    // renamed account cannot be impersonated by an old token.
    req.user = { sub: user.id, role: user.role, email: user.email };
    req.session = session;
    // 403, not 401: the session is fine, this account just may not do it. The web client signs the
    // user out on 401, so answering 401 here threw a viewer out of the dashboard for pressing a
    // button they were never allowed to press.
    if (this.reflector.getAllAndOverride<boolean>('adminOnly', targets) && user.role !== 'admin') {
      throw new ForbiddenException('Admin only');
    }
    return true;
  }
}

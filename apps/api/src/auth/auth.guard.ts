import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../common/prisma.service';

export const Public = () => SetMetadata('isPublic', true);
export const AdminOnly = () => SetMetadata('adminOnly', true);

interface TokenPayload { sub: string; role?: string }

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
    const header: string | undefined = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException();
    let payload: TokenPayload;
    try {
      payload = await this.jwt.verifyAsync<TokenPayload>(header.slice(7));
    } catch {
      throw new UnauthorizedException();
    }
    // The token proves who signed in; it is not the last word on the account. The user and the role
    // are read on every request, so deleting an account or changing a role takes effect at once
    // instead of waiting for the 12-hour token to expire.
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub }, select: { id: true, role: true } });
    if (!user) throw new UnauthorizedException();
    req.user = { sub: user.id, role: user.role };
    // 403, not 401: the session is fine, this account just may not do it. The web client signs the
    // user out on 401, so answering 401 here threw a viewer out of the dashboard for pressing a
    // button they were never allowed to press.
    if (this.reflector.getAllAndOverride<boolean>('adminOnly', targets) && user.role !== 'admin') {
      throw new ForbiddenException('Admin only');
    }
    return true;
  }
}

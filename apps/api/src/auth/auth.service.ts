import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { isUUID } from 'class-validator';
import { PrismaService } from '../common/prisma.service';
import { hashPassword, verifyPassword } from '@awcit/core';
import { hashToken, SessionRef } from './session';

/** A well-formed hash of nothing: verified against when the email is unknown, to keep timing equal. */
const DUMMY_HASH = `${'0'.repeat(32)}:${'0'.repeat(128)}`;

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService, private readonly jwt: JwtService) {}

  async login(email: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    // Same error for unknown email and wrong password, and the same work: without a hash to check
    // against, an unknown email answered faster than a wrong password and told an attacker which
    // addresses exist.
    const stored = user?.passwordHash ?? DUMMY_HASH;
    const ok = await verifyPassword(password, stored);
    if (!user || !ok) {
      throw new UnauthorizedException('Invalid email or password');
    }
    return { token: await this.sessionToken(user), user: { id: user.id, email: user.email, role: user.role } };
  }

  /** The id keeps two sign-ins in one second apart, so ending one does not end the other. */
  private sessionToken(user: { id: string; role: string; sessionVersion: number }): Promise<string> {
    return this.jwt.signAsync({ sub: user.id, role: user.role, ver: user.sessionVersion }, { jwtid: randomUUID() });
  }

  /** Ends the session this token belongs to. A token that no longer verifies is already over. */
  async endSession(token: string): Promise<void> {
    let payload: { sub?: string; scope?: string; exp?: number };
    try { payload = await this.jwt.verifyAsync(token); } catch { return; }
    if (!payload.sub || !isUUID(payload.sub) || payload.scope || !payload.exp) return;
    await this.prisma.revokedSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    // Nothing to end for an account that was deleted meanwhile.
    if (!(await this.prisma.user.findUnique({ where: { id: payload.sub }, select: { id: true } }))) return;
    await this.prisma.revokedSession.createMany({
      data: [{ tokenHash: hashToken(token), userId: payload.sub, expiresAt: new Date(payload.exp * 1000) }],
      skipDuplicates: true,
    });
  }

  /**
   * Changes the account's own password, ends all of its sessions, and answers with a new one for the
   * browser that asked. The refusal is a 400: a 401 would sign the web client out over a typo.
   */
  async changePassword(userId: string, current: string, next: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException();
    if (!(await verifyPassword(current, user.passwordHash))) throw new BadRequestException('the current password is wrong');
    if (current === next) throw new BadRequestException('the new password is the same as the current one');
    // Matched on the hash that was checked, so a reset that lands in between is not undone.
    const { count } = await this.prisma.user.updateMany({
      where: { id: userId, passwordHash: user.passwordHash },
      data: { passwordHash: await hashPassword(next), sessionVersion: { increment: 1 } },
    });
    if (!count) throw new BadRequestException('the current password is wrong');
    return { token: await this.sessionToken({ ...user, sessionVersion: user.sessionVersion + 1 }), role: user.role };
  }

  /** An admin's reset for somebody else's account. Every session of that account ends with it. */
  async resetPassword(actorId: string, userId: string, next: string): Promise<void> {
    if (actorId === userId) throw new BadRequestException('change your own password with the current one');
    const { count } = await this.prisma.user.updateMany({
      where: { id: userId },
      data: { passwordHash: await hashPassword(next), sessionVersion: { increment: 1 } },
    });
    if (!count) throw new NotFoundException();
  }

  /**
   * A short ticket the browser uses once to open the live socket. The socket URL carries this
   * instead of the session token, because a query string ends up in proxy access logs.
   */
  async wsTicket(userId: string, session?: SessionRef) {
    // The ticket names the session that asked for it, so the socket ends when that session does.
    const claims = { sub: userId, scope: 'ws', ver: session?.version ?? 0, ses: session?.tokenHash ?? '' };
    const ticket = await this.jwt.signAsync(claims, { expiresIn: '60s', jwtid: randomUUID() });
    return { ticket, expiresIn: 60 };
  }

  /** The signed-in account, for the dashboard shell. */
  async me(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException();
    return { id: user.id, email: user.email, role: user.role };
  }
}

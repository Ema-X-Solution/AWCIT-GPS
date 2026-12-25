import { randomUUID } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../common/prisma.service';
import { verifyPassword } from '@awcit/core';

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
    const token = await this.jwt.signAsync({ sub: user.id, role: user.role });
    return { token, user: { id: user.id, email: user.email, role: user.role } };
  }

  /**
   * A short ticket the browser uses once to open the live socket. The socket URL carries this
   * instead of the session token, because a query string ends up in proxy access logs.
   */
  async wsTicket(userId: string) {
    const ticket = await this.jwt.signAsync({ sub: userId, scope: 'ws' }, { expiresIn: '60s', jwtid: randomUUID() });
    return { ticket, expiresIn: 60 };
  }

  /** The signed-in account, for the dashboard shell. */
  async me(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException();
    return { id: user.id, email: user.email, role: user.role };
  }
}

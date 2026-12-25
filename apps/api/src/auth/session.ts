import { createHash } from 'node:crypto';
import { isUUID } from 'class-validator';
import type { PrismaService } from '../common/prisma.service';

/** What ties a request, or a live socket, to the sign-in it came from. */
export interface SessionRef { userId: string; version: number; tokenHash: string }

/** A session is named by the hash of its token: the token itself is never stored. */
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

/**
 * The account behind a session, or null when the session is over: the account is gone, its password
 * changed since, or this session was signed out. Read on every request, so each takes effect at once.
 */
export async function liveAccount(prisma: PrismaService, session: SessionRef) {
  // A signed token that names no account is not a session; asking the database with it is an error.
  if (!isUUID(session.userId)) return null;
  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: {
      id: true, role: true, email: true, sessionVersion: true,
      revokedSessions: { where: { tokenHash: session.tokenHash }, select: { tokenHash: true } },
    },
  });
  if (!user || user.sessionVersion !== session.version || user.revokedSessions.length) return null;
  return { id: user.id, role: user.role, email: user.email };
}

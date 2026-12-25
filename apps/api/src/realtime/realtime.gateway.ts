import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server, WebSocket } from 'ws';
import { IncomingMessage } from 'node:http';
import { liveAccount, SessionRef } from '../auth/session';
import { PrismaService } from '../common/prisma.service';
import { VehiclesService } from '../vehicles/vehicles.service';
import { PgListener } from './pg-listener.service';
import { CommandsService } from '../commands/commands.service';

/**
 * What a broadcast reads about each account: its version, and the ended sessions that could belong to
 * a socket in hand. The revocation table only grows, so it is read by the hashes on this connection
 * and only while they would still be honoured - not row by row for every event pushed.
 */
const accountState = (tokenHashes: string[]) => ({
  id: true,
  sessionVersion: true,
  revokedSessions: {
    where: { tokenHash: { in: tokenHashes }, expiresAt: { gt: new Date() } },
    select: { tokenHash: true },
  },
}) as const;

function sessionCheck(accounts: { id: string; sessionVersion: number; revokedSessions: { tokenHash: string }[] }[]) {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  return (session: SessionRef): boolean => {
    const account = byId.get(session.userId);
    return !!account && account.sessionVersion === session.version
      && !account.revokedSessions.some((ended) => ended.tokenHash === session.tokenHash);
  };
}

/**
 * Pushes vehicle updates and new alerts to logged-in browsers. Connect with /ws?token=<ticket>,
 * where the ticket comes from GET /auth/ws-ticket and lives for a minute.
 */
@Injectable()
@WebSocketGateway({ path: '/ws' })
export class RealtimeGateway implements OnGatewayConnection, OnModuleInit {
  @WebSocketServer() server!: Server;

  private readonly log = new Logger(RealtimeGateway.name);
  /** Tickets already spent, kept until they would have expired anyway. */
  private readonly spent = new Map<string, number>();
  private readonly sessions = new WeakMap<WebSocket, { expires: number; session: SessionRef }>();

  constructor(
    private readonly jwt: JwtService,
    private readonly listener: PgListener,
    private readonly vehicles: VehiclesService,
    private readonly prisma: PrismaService,
    private readonly commands: CommandsService,
  ) {}

  onModuleInit(): void {
    this.listener.on('vehicle_updated', async (id: string) => {
      try { await this.broadcast(id, { type: 'vehicle', vehicle: await this.vehicles.get(id) }); } catch { /* vehicle deleted */ }
    });
    // A device that reported: the activation screens and the device table follow this instead of
    // polling. The ingest already collects the marks into one message per second, so this handler is
    // not on the packet path.
    this.listener.on('device_updated', async (payload: string) => {
      let devices: Array<{ id: string; lastSeenAt: string; validFix?: boolean }>;
      try {
        const parsed = JSON.parse(payload) as { devices?: Array<{ id: string; lastSeenAt: string; validFix?: boolean }> };
        devices = Array.isArray(parsed.devices) ? parsed.devices : [];
      } catch {
        return;
      }
      if (devices.length > 0) await this.broadcastToAdmins({ type: 'device', devices });
    });
    // A device answered a command. The reply is linked to the last command that device was given and
    // pushed to the screens that can show it; a reply nobody was waiting for is kept and not pushed.
    this.listener.on('command_reply', async (id: string) => {
      try {
        const linked = await this.commands.linkReply(id);
        if (linked) await this.broadcastToAdmins({ type: 'command.reply', ...linked });
      } catch { /* the reply is stored either way; a push that fails is not a lost row */ }
    });
    this.listener.on('alert_created', async (id: string) => {
      try {
        const alert = await this.prisma.alert.findUnique({
          where: { id }, include: { vehicle: { select: { id: true, name: true, plate: true } } },
        });
        if (alert) await this.broadcast(alert.vehicleId, { type: 'alert', alert });
      } catch (error) {
        // An event handler's rejection has no caller to catch it: it would end the whole process.
        this.log.warn(`alert push failed: ${(error as Error).name}`);
      }
    });
  }

  async handleConnection(client: WebSocket, req: IncomingMessage): Promise<void> {
    const token = new URL(req.url ?? '', 'http://x').searchParams.get('token') ?? '';
    let payload: { sub?: string; scope?: string; exp?: number; jti?: string; ver?: number; ses?: string };
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch {
      client.close(4401, 'unauthorized');
      return;
    }
    // A session token is not a socket ticket: it may do more than listen, so only a ticket opens this.
    if (payload.scope !== 'ws' || !payload.sub || !payload.jti || !this.spend(payload.jti, payload.exp ?? 0)) {
      client.close(4401, 'unauthorized');
      return;
    }
    const session: SessionRef = { userId: payload.sub, version: payload.ver ?? 0, tokenHash: payload.ses ?? '' };
    const user = await liveAccount(this.prisma, session).catch(() => null);
    if (!user) {
      client.close(4401, 'unauthorized');
      return;
    }
    // The socket dies with its ticket. The browser asks for a new one and reconnects, so a socket
    // never outlives the session it was opened for.
    const ttlMs = (payload.exp ?? 0) * 1000 - Date.now();
    if (ttlMs <= 0) return client.close(4401, 'expired');
    this.sessions.set(client, { expires: Date.now() + ttlMs, session });
    const timer = setTimeout(() => client.close(4401, 'expired'), Math.max(0, ttlMs));
    client.on('close', () => clearTimeout(timer));
  }

  /** True the first time a ticket is seen. A ticket travels in a URL, so it opens one socket only. */
  private spend(jti: string, exp: number): boolean {
    const now = Date.now();
    for (const [id, until] of this.spent) if (until <= now) this.spent.delete(id);
    if (this.spent.has(jti)) return false;
    this.spent.set(jti, exp * 1000);
    return true;
  }

  private openSessions(): Map<WebSocket, SessionRef> {
    const open = new Map<WebSocket, SessionRef>();
    for (const client of this.server.clients) {
      const entry = this.sessions.get(client);
      if (entry && entry.expires > Date.now() && client.readyState === WebSocket.OPEN) open.set(client, entry.session);
    }
    return open;
  }

  /**
   * Sends a message to the sessions allowed to read the device list, which is admin-only: a viewer
   * holding a ticket must not learn that a tracker reported, because the same list is what tells them
   * which devices exist. The lookup runs per event, so a revoked admin stops receiving at once.
   */
  private async broadcastToAdmins(message: unknown): Promise<void> {
    const recipients = this.openSessions();
    if (!recipients.size) return;
    const sessions = [...recipients.values()];
    const allowed = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(sessions.map((session) => session.userId))] }, role: 'admin' },
      select: accountState([...new Set(sessions.map((session) => session.tokenHash))]),
    }).catch(() => []);
    const live = sessionCheck(allowed);
    const data = JSON.stringify(message);
    for (const [client, session] of recipients) {
      if (live(session) && client.readyState === WebSocket.OPEN && (this.sessions.get(client)?.expires ?? 0) > Date.now()) {
        client.send(data);
      }
    }
  }

  // One permission lookup per event, including revoked grants and ended sessions on open sockets.
  private async broadcast(vehicleId: string, message: unknown): Promise<void> {
    const recipients = this.openSessions();
    if (!recipients.size) return;
    const sessions = [...recipients.values()];
    const allowed = await this.prisma.user.findMany({
      where: {
        id: { in: [...new Set(sessions.map((session) => session.userId))] },
        OR: [
          { role: 'admin' },
          { vehicleAccess: { some: { vehicleId, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } } },
        ],
      },
      select: accountState([...new Set(sessions.map((session) => session.tokenHash))]),
    }).catch(() => []);
    const live = sessionCheck(allowed);
    const data = JSON.stringify(message);
    for (const [client, session] of recipients) {
      if (live(session) && client.readyState === WebSocket.OPEN && (this.sessions.get(client)?.expires ?? 0) > Date.now()) {
        client.send(data);
      }
    }
  }
}

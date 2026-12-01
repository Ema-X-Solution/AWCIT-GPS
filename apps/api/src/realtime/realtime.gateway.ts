import { Injectable, OnModuleInit } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server, WebSocket } from 'ws';
import { IncomingMessage } from 'node:http';
import { PrismaService } from '../common/prisma.service';
import { VehiclesService } from '../vehicles/vehicles.service';
import { PgListener } from './pg-listener.service';

/** Pushes vehicle updates and new alerts to logged-in browsers. Connect with /ws?token=JWT. */
@Injectable()
@WebSocketGateway({ path: '/ws' })
export class RealtimeGateway implements OnGatewayConnection, OnModuleInit {
  @WebSocketServer() server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly listener: PgListener,
    private readonly vehicles: VehiclesService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    this.listener.on('vehicle_updated', async (id: string) => {
      try { this.broadcast({ type: 'vehicle', vehicle: await this.vehicles.get(id) }); } catch { /* vehicle deleted */ }
    });
    this.listener.on('alert_created', async (id: string) => {
      const alert = await this.prisma.alert.findUnique({
        where: { id }, include: { vehicle: { select: { id: true, name: true, plate: true } } },
      });
      if (alert) this.broadcast({ type: 'alert', alert });
    });
  }

  async handleConnection(client: WebSocket, req: IncomingMessage): Promise<void> {
    const token = new URL(req.url ?? '', 'http://x').searchParams.get('token') ?? '';
    try { await this.jwt.verifyAsync(token); } catch { client.close(4401, 'unauthorized'); }
  }

  private broadcast(message: unknown): void {
    const data = JSON.stringify(message);
    for (const c of this.server.clients) if (c.readyState === WebSocket.OPEN) c.send(data);
  }
}

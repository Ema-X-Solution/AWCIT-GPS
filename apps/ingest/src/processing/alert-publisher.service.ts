import { Injectable } from '@nestjs/common';
import { AlertType, Prisma } from '@awcit/db';
import { PrismaService } from '../persistence/prisma.service';

export interface NewAlert {
  type: AlertType; vehicleId: string; geofenceId?: string; occurredAt: Date; lat: number; lon: number; data?: Prisma.InputJsonObject;
}

/** Saves an alert and tells the api so browsers show it on screen. */
@Injectable()
export class AlertPublisher {
  constructor(private readonly prisma: PrismaService) {}

  async publish(a: NewAlert): Promise<void> {
    // One alert per (vehicle, rule, position). A second run over the same position - a retry after the
    // worker died between the insert and the job's marker - inserts nothing and announces nothing,
    // instead of raising the same alert twice.
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO alerts (type, vehicle_id, geofence_id, occurred_at, lat, lon, data)
      VALUES (${a.type}::"AlertType", ${a.vehicleId}::uuid, ${a.geofenceId}::uuid, ${a.occurredAt}, ${a.lat}, ${a.lon}, ${a.data ? JSON.stringify(a.data) : null}::jsonb)
      ON CONFLICT (vehicle_id, type, occurred_at) DO NOTHING
      RETURNING id`;
    const id = rows[0]?.id;
    if (!id) return;
    await this.prisma.$executeRaw`SELECT pg_notify('alert_created', ${id})`;
  }
}

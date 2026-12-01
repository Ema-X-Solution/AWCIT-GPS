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
    const alert = await this.prisma.alert.create({
      data: { type: a.type, vehicleId: a.vehicleId, geofenceId: a.geofenceId, occurredAt: a.occurredAt, lat: a.lat, lon: a.lon, data: a.data },
    });
    await this.prisma.$executeRaw`SELECT pg_notify('alert_created', ${alert.id})`;
  }
}

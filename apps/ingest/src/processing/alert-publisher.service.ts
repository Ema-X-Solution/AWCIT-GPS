import { Injectable } from '@nestjs/common';
import { AlertType, Prisma } from '@awcit/db';
import { PrismaService } from '../persistence/prisma.service';

export interface NewAlert {
  type: AlertType; vehicleId: string; geofenceId?: string; occurredAt: Date;
  /** Where the vehicle was. Null when the alert is not about a position - an expiry, or a car that has
   *  never reported - and there is nothing truthful to put on the map. */
  lat: number | null; lon: number | null; data?: Prisma.InputJsonObject;
  /** The rule that fired. Null on the fixed checks, which carry no rule. */
  ruleId?: string;
  /** What the rule said, written now so the events table reads after the rule is edited. */
  message?: string;
  /** The vehicle's speed at the moment it fired, in km/h. Null when no speed applies. */
  speedKmh?: number | null;
}

/** The two statements an alert needs, so a caller inside a transaction can write through it. */
type Executor = Pick<PrismaService, '$queryRaw' | '$executeRaw'>;

/** Saves an alert and tells the api so browsers show it on screen. */
@Injectable()
export class AlertPublisher {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * `db` lets a caller write inside its own transaction - the sweeper holds a lock for its tick.
   * Answers the new alert's id, or null when this alert was already raised: notifications run
   * only for an alert that actually landed, never for a duplicate the conflict clause swallowed.
   */
  async publish(a: NewAlert, db: Executor = this.prisma): Promise<string | null> {
    // One alert per (vehicle, rule, position). A second run over the same position - a retry after the
    // worker died between the insert and the job's marker - inserts nothing and announces nothing,
    // instead of raising the same alert twice.
    //
    // The rule is part of the key (migration 0059): two rules of the same type can fire at the same
    // position - a 90 km/h overspeed rule and a 120 km/h one, both broken at once - and each is its own
    // alert. The fixed checks carry no rule, so they keep the older key over the rows where rule_id is
    // null; the two partial indexes are what make each of these statements a real ON CONFLICT target.
    const rows = a.ruleId
      ? await db.$queryRaw<Array<{ id: string }>>`
          INSERT INTO alerts (type, vehicle_id, geofence_id, occurred_at, lat, lon, data, rule_id, message, speed_kmh)
          VALUES (${a.type}::"AlertType", ${a.vehicleId}::uuid, ${a.geofenceId ?? null}::uuid, ${a.occurredAt}, ${a.lat}, ${a.lon},
                  ${a.data ? JSON.stringify(a.data) : null}::jsonb, ${a.ruleId}::uuid, ${a.message ?? null}, ${a.speedKmh ?? null})
          ON CONFLICT (vehicle_id, type, occurred_at, rule_id) WHERE rule_id IS NOT NULL DO NOTHING
          RETURNING id`
      : await db.$queryRaw<Array<{ id: string }>>`
          INSERT INTO alerts (type, vehicle_id, geofence_id, occurred_at, lat, lon, data, message, speed_kmh)
          VALUES (${a.type}::"AlertType", ${a.vehicleId}::uuid, ${a.geofenceId ?? null}::uuid, ${a.occurredAt}, ${a.lat}, ${a.lon},
                  ${a.data ? JSON.stringify(a.data) : null}::jsonb, ${a.message ?? null}, ${a.speedKmh ?? null})
          ON CONFLICT (vehicle_id, type, occurred_at) WHERE rule_id IS NULL DO NOTHING
          RETURNING id`;
    const id = rows[0]?.id;
    if (!id) return null;
    await db.$executeRaw`SELECT pg_notify('alert_created', ${id})`;
    return id;
  }
}

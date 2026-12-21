import { Prisma } from '@awcit/db';

/** A driver row with the cars it is on, which is everything the table and the dialog read. */
export type DriverWithVehicles = Prisma.DriverGetPayload<{ include: { vehicles: { include: { vehicle: true } } } }>;

/** What one row of the drivers screen is. */
export interface DriverView {
  id: string;
  name: string;
  rfid: string | null;
  phone: string | null;
  email: string | null;
  description: string | null;
  nationalId: string | null;
  /** «الجهاز الحالي». Always null today: the platform's control that would set it is disabled. */
  currentVehicleId: string | null;
  currentVehicleName: string | null;
  /** The cars in «الاجهزة», in the order they were assigned. */
  vehicles: { id: string; name: string }[];
  createdAt: Date;
  updatedAt: Date;
}

/**
 * An empty field is stored as NULL, never as an empty string: the form sends "" for a box somebody
 * cleared, and a column that holds both "" and NULL cannot be searched or sorted meaningfully.
 */
export function cleanOptional(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** The name as the platform stores it: trimmed, with runs of spaces collapsed. */
export function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

/**
 * The rows one request asks for: the search over the name and the card, the «مع الأجهزة» filter, and
 * a page. The search is case-insensitive on both, because a driver is found by either.
 */
export function driversWhere(query: { q?: string; vehicleIds?: string[] }): Prisma.DriverWhereInput {
  const and: Prisma.DriverWhereInput[] = [];
  const text = query.q?.trim();
  if (text) {
    and.push({
      OR: [
        { name: { contains: text, mode: 'insensitive' } },
        { rfid: { contains: text, mode: 'insensitive' } },
        { phone: { contains: text, mode: 'insensitive' } },
        { email: { contains: text, mode: 'insensitive' } },
      ],
    });
  }
  if (query.vehicleIds?.length) and.push({ vehicles: { some: { vehicleId: { in: query.vehicleIds } } } });
  return and.length ? { AND: and } : {};
}

/** One row as the screen reads it. The cars are de-duplicated and named, never returned as raw links. */
export function toDriverView(row: DriverWithVehicles): DriverView {
  const seen = new Set<string>();
  const vehicles: { id: string; name: string }[] = [];
  for (const link of row.vehicles) {
    if (seen.has(link.vehicleId)) continue;
    seen.add(link.vehicleId);
    vehicles.push({ id: link.vehicleId, name: link.vehicle?.name ?? '' });
  }
  const current = row.currentVehicleId ? vehicles.find((v) => v.id === row.currentVehicleId) ?? null : null;
  return {
    id: row.id,
    name: row.name,
    rfid: row.rfid,
    phone: row.phone,
    email: row.email,
    description: row.description,
    nationalId: row.nationalId,
    currentVehicleId: row.currentVehicleId,
    currentVehicleName: current?.name ?? null,
    vehicles,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

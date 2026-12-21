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

/** The table's column keys, as the settings dialog sends them. */
export type DriverSortKey = 'name' | 'currentVehicle' | 'rfid' | 'phone' | 'email' | 'description' | 'nationalId';

/** One column of the search, as a Prisma filter. The two relation columns search the car's name. */
function columnMatch(field: DriverSortKey, text: string): Prisma.DriverWhereInput {
  switch (field) {
    case 'name': return { name: { contains: text, mode: 'insensitive' } };
    case 'rfid': return { rfid: { contains: text, mode: 'insensitive' } };
    case 'phone': return { phone: { contains: text, mode: 'insensitive' } };
    case 'email': return { email: { contains: text, mode: 'insensitive' } };
    case 'description': return { description: { contains: text, mode: 'insensitive' } };
    case 'nationalId': return { nationalId: { contains: text, mode: 'insensitive' } };
    case 'currentVehicle': return { currentVehicle: { name: { contains: text, mode: 'insensitive' } } };
  }
}

/**
 * The rows one request asks for: the search, the «مع الأجهزة» filter, and a page.
 *
 * The search is case-insensitive, and it looks in the name, the card, the phone and the email — or in
 * the one column «عمود الفلتر الافتراضي» names, when the settings chose one.
 */
export function driversWhere(query: { q?: string; vehicleIds?: string[]; field?: DriverSortKey }): Prisma.DriverWhereInput {
  const and: Prisma.DriverWhereInput[] = [];
  const text = query.q?.trim();
  if (text) {
    if (query.field) and.push(columnMatch(query.field, text));
    else {
      and.push({
        OR: [
          columnMatch('name', text),
          columnMatch('rfid', text),
          columnMatch('phone', text),
          columnMatch('email', text),
        ],
      });
    }
  }
  if (query.vehicleIds?.length) and.push({ vehicles: { some: { vehicleId: { in: query.vehicleIds } } } });
  return and.length ? { AND: and } : {};
}

/**
 * The order the settings asked for, with the name as the tiebreak so a page never repeats or skips a
 * row: two drivers with the same value would otherwise come back in an order the database chooses.
 */
export function driversOrderBy(sort?: DriverSortKey, dir?: 'asc' | 'desc'): Prisma.DriverOrderByWithRelationInput[] {
  const direction = dir === 'desc' ? 'desc' : 'asc';
  const key = sort ?? 'name';
  const primary: Prisma.DriverOrderByWithRelationInput =
    key === 'currentVehicle' ? { currentVehicle: { name: direction } }
      : key === 'name' ? { name: direction }
        : { [key]: direction } as Prisma.DriverOrderByWithRelationInput;
  return key === 'name' ? [primary, { id: direction }] : [primary, { name: direction }, { id: direction }];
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

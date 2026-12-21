import { Prisma } from '@awcit/db';
import { MOVING_SPEED_KMH } from '../common/vehicle-status';

/** The two dates a state condition is measured against. */
export interface StatusContext {
  /** A position older than this counts as no contact. */
  offlineCutoff: Date;
  /** A device last heard before this counts as disconnected. */
  presenceCutoff: Date;
  /** Midnight today: a SIM that runs out today or earlier counts as expired. */
  today: Date;
}

/**
 * One of the ten filter options. Each is an independent condition: the selected ones
 * are OR-ed together, the way the platform's filter works. It is not the row badge
 * ("status"), which stays one value per vehicle.
 *
 * The keys are the platform's own codes, taken from its real requests, and they are
 * what the "state" parameter takes. Its Arabic names are machine translated and not
 * reliable ("move" comes out as "نقل", "park" as "حديقة"), so the labels here are ours.
 */
export interface StateOption {
  key: string;
  labelAr: string;
  labelEn: string;
  /**
   * false: the platform has the option but our data cannot answer it yet, so the API
   * rejects it with a clear message instead of returning a wrong list.
   */
  supported: boolean;
  prisma?: (ctx: StatusContext) => Prisma.VehicleWhereInput;
  sql?: (ctx: StatusContext) => Prisma.Sql;
  note?: string;
}

// Shared building blocks, so the Prisma filter and the SQL filter cannot drift apart.
const hasDevice = (): Prisma.VehicleWhereInput => ({ devices: { some: {} } });
const noEnabledDevice = (): Prisma.VehicleWhereInput => ({ devices: { none: { enabled: true } } });
const fresh = (ctx: StatusContext): Prisma.VehicleWhereInput => ({ lastPositionAt: { gte: ctx.offlineCutoff } });
// Connection is the device's own last packet, the same fact the table's "online" column reads.
// A vehicle whose devices have never reported has no presence to read, so its last position is
// the only evidence there is: those rows keep the old rule instead of reading offline by omission.
const neverHeard = (): Prisma.VehicleWhereInput => ({ devices: { none: { lastSeenAt: { not: null } } } });
const connected = (ctx: StatusContext): Prisma.VehicleWhereInput => ({ OR: [
  { devices: { some: { lastSeenAt: { gte: ctx.presenceCutoff } } } },
  { AND: [neverHeard(), { lastPositionAt: { gte: ctx.offlineCutoff } }] },
] });
const disconnected = (ctx: StatusContext): Prisma.VehicleWhereInput => ({ AND: [
  { devices: { none: { lastSeenAt: { gte: ctx.presenceCutoff } } } },
  { OR: [
    { devices: { some: { lastSeenAt: { not: null } } } },
    { OR: [{ lastPositionAt: null }, { lastPositionAt: { lt: ctx.offlineCutoff } }] },
  ] },
] });
const slow = (): Prisma.VehicleWhereInput => ({ OR: [{ lastSpeedKmh: { lte: MOVING_SPEED_KMH } }, { lastSpeedKmh: null }] });
const engineOn = (): Prisma.VehicleWhereInput => ({ ignition: true });
const engineOff = (): Prisma.VehicleWhereInput => ({ OR: [{ ignition: false }, { ignition: null }] });
const all = (...parts: Prisma.VehicleWhereInput[]): Prisma.VehicleWhereInput => ({ AND: parts });

// The SQL side reads the columns the table query computes (vehicles.sql.ts).
const ONLINE_SQL = Prisma.sql`"online"`;
const SLOW_SQL = Prisma.sql`"speed" <= ${MOVING_SPEED_KMH}`;
const ENGINE_ON_SQL = Prisma.sql`"ignition" IS TRUE`;
const ENGINE_OFF_SQL = Prisma.sql`coalesce("ignition", false) = false`;

/**
 * The filter's ten options, in the platform's order: the right column first, then the
 * left one, each row a pair that sits opposite its partner in the popup.
 *
 * move / stop / park / idle are four ways of looking at the same two facts, speed and
 * the ignition, and they overlap on purpose: "stop" is anything standing still,
 * "park" the standing cars with the engine off, "idle" the ones with it running.
 */
export const STATE_OPTIONS: StateOption[] = [
  {
    key: 'move', labelAr: 'متحرك', labelEn: 'moving', supported: true,
    prisma: (ctx) => all(fresh(ctx), { lastSpeedKmh: { gt: MOVING_SPEED_KMH } }),
    sql: () => Prisma.sql`${ONLINE_SQL} AND "speed" > ${MOVING_SPEED_KMH}`,
  },
  {
    key: 'engine_on', labelAr: 'المحرك شغال', labelEn: 'engine on', supported: true,
    prisma: () => engineOn(),
    sql: () => ENGINE_ON_SQL,
  },
  {
    key: 'online', labelAr: 'متصل', labelEn: 'online', supported: true,
    prisma: (ctx) => connected(ctx),
    sql: () => ONLINE_SQL,
  },
  {
    key: 'park', labelAr: 'موقف', labelEn: 'parked', supported: true,
    prisma: (ctx) => all(fresh(ctx), slow(), engineOff()),
    sql: () => Prisma.sql`${ONLINE_SQL} AND ${SLOW_SQL} AND ${ENGINE_OFF_SQL}`,
  },
  {
    key: 'expired', labelAr: 'منتهي', labelEn: 'expired', supported: true,
    prisma: (ctx) => ({ simExpiresAt: { lte: ctx.today } }),
    sql: (ctx) => Prisma.sql`"simExpiresAt" IS NOT NULL AND "simExpiresAt" <= ${ctx.today}`,
  },
  {
    key: 'stop', labelAr: 'متوقف', labelEn: 'stopped', supported: true,
    prisma: (ctx) => all(fresh(ctx), slow()),
    sql: () => Prisma.sql`${ONLINE_SQL} AND ${SLOW_SQL}`,
  },
  {
    key: 'engine_off', labelAr: 'المحرك واقف', labelEn: 'engine off', supported: true,
    prisma: () => engineOff(),
    sql: () => ENGINE_OFF_SQL,
  },
  {
    key: 'offline', labelAr: 'غير متصل', labelEn: 'offline', supported: true,
    prisma: (ctx) => disconnected(ctx),
    sql: () => Prisma.sql`NOT ${ONLINE_SQL}`,
  },
  {
    key: 'idle', labelAr: 'خامل', labelEn: 'idle', supported: true,
    prisma: (ctx) => all(fresh(ctx), slow(), engineOn()),
    sql: () => Prisma.sql`${ONLINE_SQL} AND ${SLOW_SQL} AND ${ENGINE_ON_SQL}`,
  },
  {
    key: 'inactive', labelAr: 'غير نشط', labelEn: 'inactive', supported: true,
    prisma: () => all(hasDevice(), noEnabledDevice()),
    sql: () => Prisma.sql`"hasDevice" AND NOT "deviceEnabled"`,
  },
];

/** What the popup needs per option: its code and the label to show. */
export interface StateView {
  key: string;
  labelAr: string;
  labelEn: string;
  supported: boolean;
}

export const STATE_KEYS = STATE_OPTIONS.map((o) => o.key);

/**
 * The popup's rows, right to left: each row holds the pair that sits opposite each
 * other, which is the layout the platform shows (right: move, engine_on, online,
 * park, expired / left: stop, engine_off, offline, idle, inactive).
 */
export const STATE_COLUMNS: string[][] = [
  ['move', 'stop'],
  ['engine_on', 'engine_off'],
  ['online', 'offline'],
  ['park', 'idle'],
  ['expired', 'inactive'],
];

export function stateOption(key: string): StateOption | undefined {
  return STATE_OPTIONS.find((o) => o.key === key);
}

/** The Arabic label of a row badge, for the table and the CSV export. */
export const STATUS_LABELS: Record<string, { ar: string; en: string }> = {
  moving: { ar: 'متحركة', en: 'moving' },
  idle: { ar: 'متوقفة والمحرك يعمل', en: 'idle' },
  stopped: { ar: 'متوقفة والمحرك متوقف', en: 'stopped' },
  offline: { ar: 'غير متصلة', en: 'offline' },
  disabled: { ar: 'غير نشطة', en: 'inactive' },
  expired: { ar: 'منتهية', en: 'expired' },
};

export function statusLabel(status: string, lang: 'ar' | 'en' = 'ar'): string {
  const labels = STATUS_LABELS[status];
  return labels ? labels[lang] : status;
}

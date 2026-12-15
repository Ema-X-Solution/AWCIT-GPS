import { PrismaClient } from './generated/prisma/client';

/** Creates monthly position partitions from last month to `monthsAhead` months ahead. */
export async function ensurePartitions(prisma: PrismaClient, monthsAhead = 2): Promise<void> {
  await prisma.$executeRaw`SELECT ensure_position_partitions(${monthsAhead}::int)`;
}

/** Drops position partitions and old rows past the retention window. */
export async function dropExpiredData(
  prisma: PrismaClient,
  retentionMonths: number,
  rawPacketDays: number,
  lateArrivalGraceDays = 7,
): Promise<void> {
  await prisma.$executeRaw`SELECT drop_expired_positions(${retentionMonths}::int, ${lateArrivalGraceDays}::int)`;
  await prisma.$executeRaw`DELETE FROM trips WHERE ended_at < now() - make_interval(months => ${retentionMonths}::int)`;
  await prisma.$executeRaw`DELETE FROM alerts WHERE created_at < now() - make_interval(months => ${retentionMonths}::int)`;
  await prisma.$executeRaw`DELETE FROM raw_packets WHERE received_at < now() - make_interval(days => ${rawPacketDays}::int)`;
}

/**
 * Refuses to serve a database that is in the restore pass's window but has not been contracted.
 *
 * The pass gives a row whose time source cannot be proven an unverified:v1 identity. On the expand key
 * only one row can exist per instant, so a distinct record arriving for an instant that already holds
 * an unverified identity is refused by the primary key: it is lost, silently, by any release. 0025 is
 * what lets two identities share an instant. Until it is applied, a database that holds unverified
 * rows must not serve traffic, and this is the check that enforces it instead of a document.
 */
export async function assertIdentityWindow(prisma: PrismaClient): Promise<void> {
  const [key] = await prisma.$queryRaw<Array<{ columns: number }>>`
    SELECT (SELECT count(*) FROM unnest(c.conkey) k WHERE k IS NOT NULL)::int AS columns
      FROM pg_constraint c
     WHERE c.conrelid = 'positions'::regclass AND c.contype = 'p'`;
  const [counts] = await prisma.$queryRaw<Array<{ unverified: number }>>`
    SELECT count(*)::int AS unverified FROM positions WHERE fingerprint LIKE 'unverified:v1:%'`;
  if (Number(counts?.unverified ?? 0) > 0 && Number(key?.columns ?? 0) < 3) {
    throw new Error(
      `refusing to serve: ${counts.unverified} row(s) carry an unverified identity and positions is keyed by ` +
        'fewer than (device_id, ts, fingerprint). Migration 0025 has not been applied, so a distinct record ' +
        'arriving for one of those instants would be dropped by the key. Apply 0025 before serving traffic.',
    );
  }
}

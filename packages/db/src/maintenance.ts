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
): Promise<void> {
  await prisma.$executeRaw`SELECT drop_expired_positions(${retentionMonths}::int)`;
  await prisma.$executeRaw`DELETE FROM trips WHERE ended_at < now() - make_interval(months => ${retentionMonths}::int)`;
  await prisma.$executeRaw`DELETE FROM alerts WHERE created_at < now() - make_interval(months => ${retentionMonths}::int)`;
  await prisma.$executeRaw`DELETE FROM raw_packets WHERE received_at < now() - make_interval(days => ${rawPacketDays}::int)`;
}

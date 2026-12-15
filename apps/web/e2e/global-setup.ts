import { hashPassword } from '@awcit/core';
import { createPrisma } from '@awcit/db';

/**
 * The one account the browser test signs in with, and one vehicle it can assign.
 *
 * Created here rather than by the test so a failing test never leaves a half-seeded database, and
 * the identifiers the test registers are cleaned up here too: the suite can be run again and again
 * against the same database without a manual reset.
 */
const ADMIN = { email: 'e2e-admin@awcit.test', password: 'pw-123456' };
export const E2E_VEHICLE = 'E2E truck';
export const E2E_IMEI_PREFIX = '869300000001';
/** The identifiers the leading-zero and text-identifier cases register, which sit outside the prefix. */
export const E2E_OTHER_IDENTIFIERS = ['000123', 'SN-000456', 'XX000456'];

export default async function globalSetup(): Promise<void> {
  const prisma = createPrisma();
  try {
    const stale = await prisma.device.findMany({
      where: { OR: [{ imei: { startsWith: E2E_IMEI_PREFIX } }, { imei: { in: E2E_OTHER_IDENTIFIERS } }] },
      select: { id: true },
    });
    const ids = stale.map((d) => d.id);
    if (ids.length > 0) {
      await prisma.position.deleteMany({ where: { deviceId: { in: ids } } });
      await prisma.traccarReceipt.deleteMany({ where: { deviceId: { in: ids } } });
      await prisma.deviceReplayState.deleteMany({ where: { deviceId: { in: ids } } });
      await prisma.deviceIdentifier.deleteMany({ where: { deviceId: { in: ids } } });
      await prisma.device.deleteMany({ where: { id: { in: ids } } });
    }
    await prisma.vehicle.deleteMany({ where: { name: E2E_VEHICLE } });
    await prisma.vehicle.create({ data: { name: E2E_VEHICLE } });
    await prisma.user.deleteMany({ where: { email: ADMIN.email } });
    await prisma.user.create({ data: { email: ADMIN.email, passwordHash: await hashPassword(ADMIN.password), role: 'admin' } });
  } finally {
    await prisma.$disconnect();
  }
}

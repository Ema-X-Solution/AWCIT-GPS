import { NotFoundException } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/** The account behind a request, as the auth guard sets it on the request. */
export interface Actor { sub: string; role: string }

/**
 * The vehicles an account may see. An admin sees the whole fleet (`null` means no restriction);
 * every other account sees only the vehicles shared with it, the way the platform hands a customer
 * their own objects and nothing else. No shares means no vehicles, never the whole fleet.
 */
export async function vehicleScope(prisma: PrismaService, actor: Actor | undefined): Promise<string[] | null> {
  if (!actor) return [];
  if (actor.role === 'admin') return null;
  const rows = await prisma.vehicleAccess.findMany({
    where: { userId: actor.sub, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { vehicleId: true },
  });
  return rows.map((r) => r.vehicleId);
}

/** The 404 an unknown id gives: a vehicle shared away is not even confirmed to exist. */
export async function assertVehicleAccess(prisma: PrismaService, actor: Actor | undefined, vehicleId: string): Promise<void> {
  const scope = await vehicleScope(prisma, actor);
  if (scope === null) return;
  if (!scope.includes(vehicleId)) throw new NotFoundException();
}

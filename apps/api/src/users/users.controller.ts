import { Controller, Get } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { PrismaService } from '../common/prisma.service';

/**
 * The accounts a vehicle can be shared with. Admin only: it is the list behind the sharing screen,
 * and it carries nothing but what that screen has to show.
 */
@AdminOnly()
@Controller('users')
export class UsersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list() {
    const rows = await this.prisma.user.findMany({
      select: { id: true, email: true, role: true, _count: { select: { vehicleAccess: true } } },
      orderBy: { email: 'asc' },
    });
    return rows.map((u) => ({ id: u.id, email: u.email, role: u.role, vehicles: u._count.vehicleAccess }));
  }
}

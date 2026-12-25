import { Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Req, BadRequestException } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsArray, IsEmail, IsIn, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { hashPassword } from '@awcit/core';
import { AdminOnly } from '../auth/auth.guard';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../common/prisma.service';

/** The vehicles an account is given. Sending the full list replaces the old one. */
class SetUserVehiclesDto {
  @IsArray() @IsUUID('4', { each: true }) vehicleIds!: string[];
}

/**
 * A new account. The password is the one the admin hands over; it is hashed here and never stored or
 * returned in the clear, and the response carries the account, not the password.
 */
class CreateUserDto {
  /** An address pasted with a trailing space is the same address; trim it before it is validated. */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsEmail() email!: string;
  @IsString() @MinLength(8) @MaxLength(200) password!: string;
  @IsIn(['admin', 'viewer']) role: 'admin' | 'viewer' = 'viewer';
}

class SetUserRoleDto {
  @IsIn(['admin', 'viewer']) role!: 'admin' | 'viewer';
}

class ResetPasswordDto {
  @IsString() @MinLength(8) @MaxLength(200) password!: string;
}

const ACCOUNT_FIELDS = { id: true, email: true, role: true } as const;

/**
 * The accounts and the vehicles each one may see. Admin only: this is the screen that hands a
 * customer their vehicles, which is what the viewer scope reads.
 *
 * Creating an account and changing its role live here too. Before this there was no way to add a
 * second account from the product at all: POST /users answered 404 and the auth module has no
 * register route, so a new customer meant editing the database by hand.
 */
@AdminOnly()
@Controller('users')
export class UsersController {
  constructor(private readonly prisma: PrismaService, private readonly auth: AuthService) {}

  @Get()
  async list() {
    const rows = await this.prisma.user.findMany({
      select: { id: true, email: true, role: true, vehicleAccess: { select: { vehicleId: true } } },
      orderBy: { email: 'asc' },
    });
    return rows.map((u) => ({
      id: u.id, email: u.email, role: u.role,
      vehicles: u.vehicleAccess.length,
      vehicleIds: u.vehicleAccess.map((v) => v.vehicleId),
    }));
  }

  @Post()
  async create(@Body() dto: CreateUserDto) {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
    // The unique index is the real guard; this answers with a sentence instead of a database error.
    if (existing) throw new ConflictException('an account with this email already exists');
    return this.prisma.user.create({
      data: { email, passwordHash: await hashPassword(dto.password), role: dto.role },
      select: ACCOUNT_FIELDS,
    });
  }

  /**
   * Changes an account's role. The last admin cannot be demoted: that would leave a fleet with no
   * account that can create vehicles, add devices or hand out access, and no way back in.
   */
  @Patch(':id/role')
  async setRole(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetUserRoleDto) {
    return this.prisma.$transaction(async (tx) => {
      // The admin rows are locked for the length of this transaction. Counting and then updating lets
      // two demotions race: each reads "two admins", each decides it is safe, and the fleet is left with
      // none. The second transaction blocks here until the first commits, then counts what is really left.
      const admins = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM users WHERE role = 'admin' FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id }, select: { role: true } });
      if (!user) throw new NotFoundException();
      if (user.role === 'admin' && dto.role !== 'admin' && admins.length <= 1) {
        throw new BadRequestException('the last admin account cannot be demoted');
      }
      return tx.user.update({ where: { id }, data: { role: dto.role }, select: ACCOUNT_FIELDS });
    });
  }

  /** A new password for an account whose owner lost it, or who must be signed out everywhere. */
  @Put(':id/password')
  @HttpCode(204)
  async resetPassword(@Req() req: { user: { sub: string } }, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ResetPasswordDto) {
    await this.auth.resetPassword(req.user.sub, id, dto.password);
  }

  /**
   * Deletes an account (admin only, like the rest of this controller). Its sessions, vehicle
   * access, preferences and alert reads go with it; rows that name it as their author keep the
   * record with the author cleared. An admin cannot delete themselves, and the last admin cannot
   * be deleted: either would lock the fleet out of its own administration.
   */
  @Delete(':id')
  @HttpCode(204)
  async remove(@Req() req: { user: { sub: string } }, @Param('id', ParseUUIDPipe) id: string) {
    if (req.user.sub === id) throw new BadRequestException('you cannot delete your own account');
    await this.prisma.$transaction(async (tx) => {
      // Locked like the demotion guard: two deletions racing must not both count "two admins".
      const admins = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM users WHERE role = 'admin' FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id }, select: { role: true } });
      if (!user) throw new NotFoundException();
      if (user.role === 'admin' && admins.length <= 1) {
        throw new BadRequestException('the last admin account cannot be deleted');
      }
      await tx.user.delete({ where: { id } });
    });
  }

  @Put(':id/vehicles')
  async setVehicles(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetUserVehiclesDto) {
    await this.prisma.$transaction([
      this.prisma.vehicleAccess.deleteMany({ where: { userId: id, vehicleId: { notIn: dto.vehicleIds } } }),
      ...dto.vehicleIds.map((vehicleId) =>
        this.prisma.vehicleAccess.upsert({
          where: { vehicleId_userId: { vehicleId, userId: id } },
          create: { vehicleId, userId: id },
          update: {},
        }),
      ),
    ]);
    const rows = await this.prisma.vehicleAccess.findMany({ where: { userId: id }, select: { vehicleId: true } });
    return { vehicleIds: rows.map((r) => r.vehicleId) };
  }
}

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@awcit/db';

/** Prisma constraint errors as HTTP errors the dialog can show. */
export function mapGroupError(error: unknown, name?: string): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') throw new ConflictException(name ? `group name already used: ${name}` : 'already exists');
    if (error.code === 'P2003') throw new BadRequestException('unknown vehicle id');
    if (error.code === 'P2025') throw new NotFoundException('group not found');
  }
  throw error;
}

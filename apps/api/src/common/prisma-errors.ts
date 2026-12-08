import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@awcit/db';

export interface PrismaErrorMessages {
  unique?: string;
  foreignKey?: string;
  notFound?: string;
}

/** Prisma constraint errors as the HTTP errors a dialog can show. */
export function mapPrismaError(error: unknown, messages: PrismaErrorMessages = {}): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') throw new ConflictException(messages.unique ?? 'already exists');
    if (error.code === 'P2003') throw new BadRequestException(messages.foreignKey ?? 'unknown reference');
    if (error.code === 'P2025') throw new NotFoundException(messages.notFound ?? 'not found');
  }
  throw error;
}

import { Injectable, NotFoundException } from '@nestjs/common';
import { ExpenseType } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { mapPrismaError } from '../common/prisma-errors';

const DUPLICATE = 'يوجد نوع مصروف بنفس الاسم';

/** The catalog the expense dialog's type field picks from. */
@Injectable()
export class ExpenseTypesService {
  constructor(private readonly prisma: PrismaService) {}

  private view(t: ExpenseType) {
    return { id: t.id, name: t.name, createdAt: t.createdAt, updatedAt: t.updatedAt };
  }

  async list(search?: string) {
    const text = search?.trim();
    const rows = await this.prisma.expenseType.findMany({
      where: text ? { name: { contains: text, mode: 'insensitive' } } : {},
      orderBy: { name: 'asc' },
    });
    return { items: rows.map((row) => this.view(row)), total: rows.length };
  }

  async create(name: string) {
    try {
      return this.view(await this.prisma.expenseType.create({ data: { name: name.trim() } }));
    } catch (error) {
      throw mapPrismaError(error, { unique: DUPLICATE });
    }
  }

  async update(id: string, name: string) {
    try {
      return this.view(await this.prisma.expenseType.update({ where: { id }, data: { name: name.trim() } }));
    } catch (error) {
      throw mapPrismaError(error, { unique: DUPLICATE, notFound: 'expense type not found' });
    }
  }

  async remove(id: string): Promise<void> {
    const row = await this.prisma.expenseType.findUnique({ where: { id }, select: { id: true } });
    if (!row) throw new NotFoundException('expense type not found');
    // Expenses of this type keep their numbers and lose the label (onDelete: SetNull).
    await this.prisma.expenseType.delete({ where: { id } });
  }
}

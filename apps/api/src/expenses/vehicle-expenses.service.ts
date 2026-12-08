import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, VehicleExpense } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { mapPrismaError } from '../common/prisma-errors';
import { pageArgs, pageOf } from '../common/pagination';
import { SettingsService } from '../settings/settings.service';
import { CreateVehicleExpenseDto, UpdateVehicleExpenseDto, VehicleExpensesQuery } from './expenses.dto';

type ExpenseWithType = VehicleExpense & { type: { id: string; name: string } | null };

/** A day column as "YYYY-MM-DD", which is what the dialog's date field shows. */
function day(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

/** Money and quantities leave the api as two-decimal strings, never as floats. */
function money(value: Prisma.Decimal): string {
  return value.toFixed(2);
}

/** "YYYY-MM-DD" to the Date a date column takes, or null for an empty value. */
function toDay(value: string | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(value);
  if (isNaN(date.getTime())) throw new BadRequestException('spentAt must be a date');
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function text(value: string | null | undefined): string | null {
  const clean = value?.trim();
  return clean ? clean : null;
}

/** quantity x unitCost, the only place the total is ever produced. */
function totalOf(quantity: Prisma.Decimal | number, unitCost: Prisma.Decimal | number): Prisma.Decimal {
  return new Prisma.Decimal(quantity).mul(new Prisma.Decimal(unitCost)).toDecimalPlaces(2);
}

const WITH_TYPE = { type: { select: { id: true, name: true } } } as const;

@Injectable()
export class VehicleExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  private view(e: ExpenseWithType) {
    return {
      id: e.id,
      vehicleId: e.vehicleId,
      name: e.name,
      spentAt: day(e.spentAt),
      typeId: e.typeId,
      type: e.type,
      quantity: money(e.quantity),
      unitCost: money(e.unitCost),
      // Computed by the api on every write, never accepted from a client.
      total: money(e.total),
      supplier: e.supplier,
      buyer: e.buyer,
      invoiceNumber: e.invoiceNumber,
      notes: e.notes,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
    };
  }

  private async assertVehicle(vehicleId: string): Promise<void> {
    const vehicle = await this.prisma.vehicle.findUnique({ where: { id: vehicleId }, select: { id: true } });
    if (!vehicle) throw new NotFoundException('vehicle not found');
  }

  private async find(vehicleId: string, id: string): Promise<ExpenseWithType> {
    const row = await this.prisma.vehicleExpense.findFirst({ where: { id, vehicleId }, include: WITH_TYPE });
    if (!row) throw new NotFoundException('expense not found');
    return row;
  }

  async list(vehicleId: string, query: VehicleExpensesQuery = {}) {
    await this.assertVehicle(vehicleId);
    const { page, pageSize, skip, take } = pageArgs(query);
    const search = query.q?.trim();
    const from = toDay(query.from);
    const to = toDay(query.to);
    const where: Prisma.VehicleExpenseWhereInput = {
      vehicleId,
      ...(query.typeId ? { typeId: query.typeId } : {}),
      ...(from || to
        ? { spentAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
        : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { supplier: { contains: search, mode: 'insensitive' as const } },
              { invoiceNumber: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const dir = query.dir ?? 'desc';
    const orderBy =
      query.sort === 'name' ? { name: dir }
        : query.sort === 'total' ? { total: dir }
          : query.sort === 'createdAt' ? { createdAt: dir }
            : { spentAt: { sort: dir, nulls: 'last' as const } };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vehicleExpense.findMany({ where, orderBy, skip, take, include: WITH_TYPE }),
      this.prisma.vehicleExpense.count({ where }),
    ]);
    // The tab's total column is read in one currency, taken from the platform settings.
    return { ...pageOf(rows.map((row) => this.view(row)), total, page, pageSize), currency: await this.settings.getCurrency() };
  }

  async create(vehicleId: string, dto: CreateVehicleExpenseDto) {
    await this.assertVehicle(vehicleId);
    try {
      const row = await this.prisma.vehicleExpense.create({
        data: {
          vehicleId,
          name: dto.name.trim(),
          spentAt: toDay(dto.spentAt),
          typeId: dto.typeId ?? null,
          quantity: new Prisma.Decimal(dto.quantity).toDecimalPlaces(2),
          unitCost: new Prisma.Decimal(dto.unitCost).toDecimalPlaces(2),
          total: totalOf(dto.quantity, dto.unitCost),
          supplier: text(dto.supplier),
          buyer: text(dto.buyer),
          invoiceNumber: text(dto.invoiceNumber),
          notes: text(dto.notes),
        },
        include: WITH_TYPE,
      });
      return this.view(row);
    } catch (error) {
      throw mapPrismaError(error, { foreignKey: 'expense type not found' });
    }
  }

  async update(vehicleId: string, id: string, dto: UpdateVehicleExpenseDto) {
    const existing = await this.find(vehicleId, id);
    const quantity = dto.quantity !== undefined ? new Prisma.Decimal(dto.quantity).toDecimalPlaces(2) : existing.quantity;
    const unitCost = dto.unitCost !== undefined ? new Prisma.Decimal(dto.unitCost).toDecimalPlaces(2) : existing.unitCost;
    try {
      const row = await this.prisma.vehicleExpense.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.spentAt !== undefined ? { spentAt: toDay(dto.spentAt) } : {}),
          ...(dto.typeId !== undefined ? { typeId: dto.typeId } : {}),
          quantity,
          unitCost,
          total: totalOf(quantity, unitCost),
          ...(dto.supplier !== undefined ? { supplier: text(dto.supplier) } : {}),
          ...(dto.buyer !== undefined ? { buyer: text(dto.buyer) } : {}),
          ...(dto.invoiceNumber !== undefined ? { invoiceNumber: text(dto.invoiceNumber) } : {}),
          ...(dto.notes !== undefined ? { notes: text(dto.notes) } : {}),
        },
        include: WITH_TYPE,
      });
      return this.view(row);
    } catch (error) {
      throw mapPrismaError(error, { foreignKey: 'expense type not found' });
    }
  }

  async remove(vehicleId: string, id: string): Promise<void> {
    await this.find(vehicleId, id);
    await this.prisma.vehicleExpense.delete({ where: { id } });
  }
}

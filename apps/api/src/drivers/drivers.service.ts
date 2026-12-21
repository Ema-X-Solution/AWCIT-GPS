import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@awcit/db';
import { PrismaService } from '../common/prisma.service';
import { mapPrismaError } from '../common/prisma-errors';
import { DriversQuery, SaveDriverDto } from './drivers.dto';
import { cleanName, cleanOptional, driversOrderBy, driversWhere, toDriverView } from './drivers.logic';

/** What the include has to bring back for one row to be drawn: the cars, with their names. */
const WITH_VEHICLES = { vehicles: { include: { vehicle: true } } } as const;
const NOT_FOUND = 'driver not found';

@Injectable()
export class DriversService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The drivers a page asks for. The answer carries the total as well as the rows: without it a full
   * page cannot be told from the last one.
   */
  async list(query: DriversQuery) {
    const where = driversWhere(query);
    const limit = query.limit ?? 20;
    const offset = query.offset ?? 0;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.driver.findMany({
        where,
        include: WITH_VEHICLES,
        // The platform sorts by name, ascending, unless its settings dialog chose another column or
        // the other direction.
        orderBy: driversOrderBy(query.sort, query.dir),
        take: limit,
        skip: offset,
      }),
      this.prisma.driver.count({ where }),
    ]);
    return { rows: rows.map(toDriverView), total, limit, offset };
  }

  async get(id: string) {
    const row = await this.prisma.driver.findUnique({ where: { id }, include: WITH_VEHICLES });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toDriverView(row);
  }

  async create(input: SaveDriverDto) {
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        const driver = await tx.driver.create({
          data: {
            name: cleanName(input.name),
            rfid: cleanOptional(input.rfid),
            phone: cleanOptional(input.phone),
            email: cleanOptional(input.email),
            description: cleanOptional(input.description),
          },
        });
        await this.assign(tx, driver.id, input.vehicleIds ?? []);
        return driver.id;
      });
      return this.get(id);
    } catch (error) {
      throw mapPrismaError(error);
    }
  }

  /** The form sends the whole driver, so an edit replaces every field and the whole list of cars. */
  async update(id: string, input: SaveDriverDto) {
    await this.get(id);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.driver.update({
          where: { id },
          data: {
            name: cleanName(input.name),
            rfid: cleanOptional(input.rfid),
            phone: cleanOptional(input.phone),
            email: cleanOptional(input.email),
            description: cleanOptional(input.description),
          },
        });
        await this.assign(tx, id, input.vehicleIds ?? []);
      });
    } catch (error) {
      throw mapPrismaError(error, { notFound: NOT_FOUND });
    }
    return this.get(id);
  }

  /**
   * Deleting a driver removes its links and leaves the cars alone: a car does not carry a driver that
   * no longer exists.
   */
  async remove(id: string): Promise<void> {
    try {
      await this.prisma.driver.delete({ where: { id } });
    } catch (error) {
      throw mapPrismaError(error, { notFound: NOT_FOUND });
    }
  }

  /**
   * Sets the full list of cars the driver is on. A car that is no longer in the list is unlinked, so
   * the caller's list is the answer, not an addition to what was there.
   */
  private async assign(tx: Prisma.TransactionClient, driverId: string, vehicleIds: string[]): Promise<void> {
    const ids = [...new Set(vehicleIds)];
    if (ids.length) {
      // A silent no-op on an unknown id would hide a client bug, so it is rejected instead.
      const found = await tx.vehicle.count({ where: { id: { in: ids } } });
      if (found !== ids.length) throw new BadRequestException('unknown vehicle id in vehicleIds');
    }
    await tx.driverVehicle.deleteMany({
      where: { driverId, ...(ids.length ? { vehicleId: { notIn: ids } } : {}) },
    });
    if (!ids.length) return;
    await tx.driverVehicle.createMany({
      data: ids.map((vehicleId) => ({ driverId, vehicleId })),
      skipDuplicates: true,
    });
  }
}

import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { CreateVehicleExpenseDto, UpdateVehicleExpenseDto, VehicleExpensesQuery } from './expenses.dto';
import { VehicleExpensesService } from './vehicle-expenses.service';

/** The "expenses" tab of a vehicle. */
@Controller('vehicles/:id/expenses')
export class VehicleExpensesController {
  constructor(private readonly expenses: VehicleExpensesService) {}

  @Get() list(@Param('id', ParseUUIDPipe) id: string, @Query() query: VehicleExpensesQuery) {
    return this.expenses.list(id, query);
  }

  @AdminOnly() @Post() create(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateVehicleExpenseDto) {
    return this.expenses.create(id, dto);
  }

  @AdminOnly() @Patch(':expenseId')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('expenseId', ParseUUIDPipe) expenseId: string,
    @Body() dto: UpdateVehicleExpenseDto,
  ) {
    return this.expenses.update(id, expenseId, dto);
  }

  @AdminOnly() @Delete(':expenseId') @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string, @Param('expenseId', ParseUUIDPipe) expenseId: string) {
    await this.expenses.remove(id, expenseId);
  }
}

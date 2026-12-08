import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { CreateExpenseTypeDto, UpdateExpenseTypeDto } from './expenses.dto';
import { ExpenseTypesService } from './expense-types.service';

/** The expense type catalog, shared by every vehicle. */
@Controller('expense-types')
export class ExpenseTypesController {
  constructor(private readonly types: ExpenseTypesService) {}

  @Get() list(@Query('q') q?: string) {
    return this.types.list(q);
  }

  @AdminOnly() @Post() create(@Body() dto: CreateExpenseTypeDto) {
    return this.types.create(dto.name);
  }

  @AdminOnly() @Patch(':typeId') update(@Param('typeId', ParseUUIDPipe) typeId: string, @Body() dto: UpdateExpenseTypeDto) {
    return this.types.update(typeId, dto.name ?? '');
  }

  @AdminOnly() @Delete(':typeId') @HttpCode(204) async remove(@Param('typeId', ParseUUIDPipe) typeId: string) {
    await this.types.remove(typeId);
  }
}

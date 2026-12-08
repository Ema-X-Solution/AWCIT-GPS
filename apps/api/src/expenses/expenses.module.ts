import { Module } from '@nestjs/common';
import { ExpenseTypesController } from './expense-types.controller';
import { ExpenseTypesService } from './expense-types.service';
import { VehicleExpensesController } from './vehicle-expenses.controller';
import { VehicleExpensesService } from './vehicle-expenses.service';

@Module({
  controllers: [VehicleExpensesController, ExpenseTypesController],
  providers: [VehicleExpensesService, ExpenseTypesService],
})
export class ExpensesModule {}

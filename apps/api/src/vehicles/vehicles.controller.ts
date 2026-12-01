import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { IsInt, IsOptional, IsString, Max, Min, MinLength } from 'class-validator';
import { AdminOnly } from '../auth/auth.guard';
import { VehiclesService } from './vehicles.service';

class CreateVehicleDto {
  @IsString() @MinLength(1) name!: string;
  @IsOptional() @IsString() plate?: string;
  @IsOptional() @IsString() type?: string;
  @IsOptional() @IsInt() @Min(10) @Max(250) speedLimitKmh?: number;
}
class UpdateVehicleDto {
  @IsOptional() @IsString() @MinLength(1) name?: string;
  @IsOptional() @IsString() plate?: string;
  @IsOptional() @IsString() type?: string;
  @IsOptional() @IsInt() @Min(10) @Max(250) speedLimitKmh?: number;
}

@Controller('vehicles')
export class VehiclesController {
  constructor(private readonly vehicles: VehiclesService) {}

  @Get() list() { return this.vehicles.list(); }
  @Get(':id') get(@Param('id', ParseUUIDPipe) id: string) { return this.vehicles.get(id); }
  @AdminOnly() @Post() create(@Body() dto: CreateVehicleDto) { return this.vehicles.create(dto); }
  @AdminOnly() @Patch(':id') update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVehicleDto) { return this.vehicles.update(id, dto); }
  @AdminOnly() @Delete(':id') remove(@Param('id', ParseUUIDPipe) id: string) { return this.vehicles.remove(id); }
}

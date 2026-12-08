import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, Min, MinLength } from 'class-validator';
import { AdminOnly } from '../auth/auth.guard';
import { ListVehiclesQuery } from './vehicles.query';
import { VehiclesService } from './vehicles.service';

class CreateVehicleDto {
  @IsString() @MinLength(1) name!: string;
  @IsOptional() @IsString() plate?: string;
  @IsOptional() @IsString() type?: string;
  @IsOptional() @IsInt() @Min(10) @Max(250) speedLimitKmh?: number;
}
/**
 * The dialog tabs map one to one onto these columns: main, icons, advanced, accuracy, trail.
 * Everything is optional so a tab can save on its own.
 */
class UpdateVehicleDto {
  @IsOptional() @IsString() @MinLength(1) name?: string;
  @IsOptional() @IsString() plate?: string;
  @IsOptional() @IsString() type?: string;
  @IsOptional() @IsInt() @Min(10) @Max(250) speedLimitKmh?: number;

  // Advanced tab
  @IsOptional() @IsString() groupName?: string | null;
  @IsOptional() @IsString() phone?: string | null;
  @IsOptional() @IsString() installDate?: string | null;
  @IsOptional() @IsString() simActivatedAt?: string | null;
  @IsOptional() @IsString() simExpiresAt?: string | null;
  @IsOptional() @IsString() registrationNo?: string | null;
  @IsOptional() @IsString() vin?: string | null;
  @IsOptional() @IsString() ownerName?: string | null;
  @IsOptional() @IsString() notes?: string | null;
  @IsOptional() @IsString() comment?: string | null;

  // Icons tab
  @IsOptional() @IsIn(['arrow', 'side']) iconType?: string;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) iconColorMoving?: string;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) iconColorStopped?: string;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) iconColorOffline?: string;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) iconColorEngine?: string;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) iconColorBlocked?: string;

  // Accuracy tab
  @IsOptional() @IsBoolean() gpsCheck?: boolean;
  @IsOptional() @IsIn(['gps', 'ignition']) detectMoveBy?: string;
  @IsOptional() @IsIn(['gps', 'obd']) detectSpeedBy?: string;
  @IsOptional() @IsInt() @Min(0) @Max(200) minMoveSpeedKmh?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) fuelIncreaseThreshold?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) fuelTheftThreshold?: number;

  // Trail tab
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) trailColor?: string;
  @IsOptional() @IsInt() @Min(0) @Max(10) trailLength?: number;
}

@Controller('vehicles')
export class VehiclesController {
  constructor(private readonly vehicles: VehiclesService) {}

  @Get() list(@Query() query: ListVehiclesQuery) { return this.vehicles.list(query); }
  @Get(':id') get(@Param('id', ParseUUIDPipe) id: string) { return this.vehicles.get(id); }
  @AdminOnly() @Post() create(@Body() dto: CreateVehicleDto) { return this.vehicles.create(dto); }
  @AdminOnly() @Patch(':id') update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVehicleDto) { return this.vehicles.update(id, dto); }
  @AdminOnly() @Delete(':id') remove(@Param('id', ParseUUIDPipe) id: string) { return this.vehicles.remove(id); }
}

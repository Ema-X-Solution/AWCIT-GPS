import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsArray, IsBoolean, IsISO8601, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, Min, MinLength } from 'class-validator';
import { AdminOnly } from '../auth/auth.guard';
import { Actor, vehicleScope } from '../common/vehicle-scope';
import { PrismaService } from '../common/prisma.service';
import { CreateVehicleGroupDto, RenameVehicleGroupDto, SetGroupMembersDto, UpdateVehicleGroupSettingsDto, VehicleGroupsQuery } from '../groups/groups.dto';
import { VehicleGroupsService } from '../groups/groups.service';
import { ListVehiclesQuery, VehicleExportQuery, VehicleTableQuery } from './vehicles.query';
import { VehiclesService } from './vehicles.service';

class CreateVehicleDto {
  @IsString() @MinLength(1) @Matches(/\S/) name!: string;
  @IsOptional() @IsString() plate?: string;
  @IsOptional() @IsString() type?: string;
  /**
   * The identifier the vehicle carries, typed once in the dialog: the tracker's IMEI, or the unit id
   * Electron AVL knows the car by. It is saved whether or not the activation block is ticked, because
   * the activation panel registers the device later from this value alone.
   */
  @IsOptional() @IsString() @Matches(/^(?:\d{15}|(?=.*[^0-9])[\s\S]+)$/, {
    message: 'a numeric identifier must be a 15-digit IMEI',
  }) electronUnitId?: string | null;
  /** Omitted or null means no limit: the overspeed rule does not run for this vehicle. */
  @IsOptional() @IsInt() @Min(10) @Max(250) speedLimitKmh?: number | null;
}

/**
 * The dialog tabs map one to one onto these columns: main, icons, advanced, accuracy, trail.
 * Everything is optional so a tab can save on its own.
 */
class UpdateVehicleDto {
  @IsOptional() @IsString() @MinLength(1) @Matches(/\S/) name?: string;
  @IsOptional() @IsString() plate?: string;
  @IsOptional() @IsString() type?: string;
  /** The vehicle's own identifier, saved from the dialog's IMEI field with or without activation. */
  @IsOptional() @IsString() @Matches(/^(?:\d{15}|(?=.*[^0-9])[\s\S]+)$/, {
    message: 'a numeric identifier must be a 15-digit IMEI',
  }) electronUnitId?: string | null;
  /**
   * A number sets the limit, null clears it, and leaving it out keeps the current value. The column is
   * nullable since 0028: before that a null here reached the database and came back as a 500.
   */
  @IsOptional() @IsInt() @Min(10) @Max(250) speedLimitKmh?: number | null;

  // Group: an id to join one, null to leave the current one.
  @IsOptional() @IsUUID() groupId?: string | null;
  /**
   * Compatibility with the dialog that is live today, which still saves the group as a
   * free-text name: the name is matched to a group, or a group is created for it.
   * The new dialog sends groupId instead.
   */
  @IsOptional() @IsString() groupName?: string | null;

  // Advanced tab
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
  @IsOptional() @IsNumber() @Min(0) @Max(50) trailDistanceKm?: number;
}

/** A response object we only set headers on, so the api needs no express types. */
type HeaderSetter = { setHeader(name: string, value: string): void };

/** The request, as far as these routes read it: the account the guard signed in. */
type Authed = { user: Actor };

/** The accounts allowed to see one vehicle. Sending the full list replaces the old one. */
class SetVehicleAccessDto {
  @IsArray() @IsUUID('4', { each: true }) userIds!: string[];
  /** An end date for the share, or nothing for one that does not expire. */
  @IsOptional() @Transform(({ value }) => (value === '' ? null : value)) @IsISO8601({ strict: true }) expiresAt?: string | null;
}

@Controller('vehicles')
export class VehiclesController {
  constructor(
    private readonly vehicles: VehiclesService,
    private readonly groups: VehicleGroupsService,
    private readonly prisma: PrismaService,
  ) {}

  /** Live feed for the map and the floating list. Plain array unless page/pageSize is sent. */
  @Get()
  async list(@Req() req: Authed, @Query() query: ListVehiclesQuery) {
    return this.vehicles.list(query, await vehicleScope(this.prisma, req.user));
  }

  /** The ten filter options and their codes, for the popup. Also before @Get(':id'). */
  @Get('states') states() { return this.vehicles.states(); }

  /** The table: filter, sort and page on the server. Declared before @Get(':id') on purpose. */
  @Get('table')
  async table(@Req() req: Authed, @Query() query: VehicleTableQuery) {
    return this.vehicles.table(query, await vehicleScope(this.prisma, req.user));
  }

  /** The same result as the table, as a file. Declared before @Get(':id') on purpose. */
  @Get('export.csv')
  async exportCsv(@Req() req: Authed, @Query() query: VehicleExportQuery, @Res({ passthrough: true }) res: HeaderSetter) {
    const { filename, body } = await this.vehicles.exportCsv(query, await vehicleScope(this.prisma, req.user));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return body;
  }

  // --- Groups live under /vehicles/groups, so they are declared before @Get(':id') too. ---

  @Get('groups')
  async listGroups(@Req() req: Authed, @Query() query: VehicleGroupsQuery) {
    return this.groups.list(query, await vehicleScope(this.prisma, req.user));
  }

  @AdminOnly() @Post('groups')
  createGroup(@Body() dto: CreateVehicleGroupDto) { return this.groups.create(dto); }

  @AdminOnly() @Patch('groups/:id')
  renameGroup(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RenameVehicleGroupDto) {
    return this.groups.rename(id, dto.name);
  }

  /** The two fields the groups screen owns for forwarding: «الجهة/الشركة» and the PB switch. */
  @AdminOnly() @Patch('groups/:id/settings')
  updateGroupSettings(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVehicleGroupSettingsDto) {
    return this.groups.updateSettings(id, dto);
  }

  @AdminOnly() @Put('groups/:id/members')
  setGroupMembers(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetGroupMembersDto) {
    return this.groups.setMembers(id, dto.vehicleIds);
  }

  @AdminOnly() @Delete('groups/:id') @HttpCode(204)
  async removeGroup(@Param('id', ParseUUIDPipe) id: string) { await this.groups.remove(id); }

  // --- Single vehicle ---

  @Get(':id')
  async get(@Req() req: Authed, @Param('id', ParseUUIDPipe) id: string) {
    return this.vehicles.get(id, await vehicleScope(this.prisma, req.user));
  }

  /** Who this vehicle is shared with. Admin only: sharing is how a customer gets a vehicle at all. */
  @AdminOnly() @Get(':id/access')
  access(@Param('id', ParseUUIDPipe) id: string) { return this.vehicles.access(id); }

  @AdminOnly() @Put(':id/access')
  setAccess(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetVehicleAccessDto) {
    return this.vehicles.setAccess(id, dto.userIds, dto.expiresAt);
  }
  @AdminOnly() @Post() create(@Body() dto: CreateVehicleDto) { return this.vehicles.create(dto); }
  @AdminOnly() @Patch(':id') update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateVehicleDto) {
    return this.vehicles.update(id, dto);
  }
  @AdminOnly() @Delete(':id') remove(@Param('id', ParseUUIDPipe) id: string) { return this.vehicles.remove(id); }
}

import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { CreateGroupDto, GroupVehiclesDto, UpdateGroupDto } from './groups.dto';
import { GroupsService } from './groups.service';

/** Groups (مجموعات): named sets of vehicles the list can filter and group by. */
@Controller('groups')
export class GroupsController {
  constructor(private readonly groups: GroupsService) {}

  @Get() list() { return this.groups.list(); }
  @Get(':id') get(@Param('id', ParseUUIDPipe) id: string) { return this.groups.get(id); }

  @AdminOnly() @Post() create(@Body() dto: CreateGroupDto) { return this.groups.create(dto); }
  @AdminOnly() @Patch(':id') update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateGroupDto) {
    return this.groups.update(id, dto);
  }
  @AdminOnly() @Delete(':id') remove(@Param('id', ParseUUIDPipe) id: string) { return this.groups.remove(id); }

  @AdminOnly() @Post(':id/vehicles') addVehicles(@Param('id', ParseUUIDPipe) id: string, @Body() dto: GroupVehiclesDto) {
    return this.groups.addVehicles(id, dto.vehicleIds);
  }
  @AdminOnly() @Delete(':id/vehicles/:vehicleId')
  removeVehicle(@Param('id', ParseUUIDPipe) id: string, @Param('vehicleId', ParseUUIDPipe) vehicleId: string) {
    return this.groups.removeVehicle(id, vehicleId);
  }
}

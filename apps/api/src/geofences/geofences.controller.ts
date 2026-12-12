import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { CreateGeofenceGroupDto, GeofenceGroupsQuery, RenameGeofenceGroupDto, SetGeofenceGroupZonesDto } from './geofence-groups.dto';
import { GeofenceDto, UpdateGeofenceDto, VisibilityDto } from './geofences.dto';
import { GeofencesService } from './geofences.service';

@Controller('geofences')
export class GeofencesController {
  constructor(private readonly service: GeofencesService) {}

  @Get()
  list() {
    return this.service.list();
  }

  @Get('groups')
  listGroups(@Query() query: GeofenceGroupsQuery) {
    return this.service.listGroups(query);
  }

  @AdminOnly() @Post('groups')
  createGroup(@Body() dto: CreateGeofenceGroupDto) {
    return this.service.createGroup(dto);
  }

  @AdminOnly() @Patch('groups/:id')
  renameGroup(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RenameGeofenceGroupDto) {
    return this.service.renameGroup(id, dto);
  }

  @AdminOnly() @Put('groups/:id/zones')
  setGroupZones(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetGeofenceGroupZonesDto) {
    return this.service.setGroupZones(id, dto);
  }

  @AdminOnly() @Delete('groups/:id') @HttpCode(204)
  removeGroup(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeGroup(id);
  }

  @AdminOnly()
  @Post()
  create(@Body() dto: GeofenceDto) {
    return this.service.create(dto);
  }

  @AdminOnly()
  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateGeofenceDto) {
    return this.service.update(id, dto);
  }

  @AdminOnly()
  @Patch(':id/visibility')
  setVisible(@Param('id', ParseUUIDPipe) id: string, @Body() dto: VisibilityDto) {
    return this.service.setVisible(id, dto);
  }

  @AdminOnly()
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }
}

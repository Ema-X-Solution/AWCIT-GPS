import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { CreateLandmarkDto, UpdateLandmarkDto, CreateRoadDto, UpdateRoadDto, CreateGroupDto } from './maplayers.dto';
import { MapLayersService } from './maplayers.service';

@Controller()
export class MapLayersController {
  constructor(private readonly service: MapLayersService) {}

  @AdminOnly()
  @Get('landmarks')
  listLandmarks() {
    return this.service.listLandmarks();
  }

  @AdminOnly()
  @Post('landmarks')
  createLandmark(@Body() dto: CreateLandmarkDto) {
    return this.service.createLandmark(dto);
  }

  @AdminOnly()
  @Patch('landmarks/:id')
  updateLandmark(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLandmarkDto) {
    return this.service.updateLandmark(id, dto);
  }

  @AdminOnly()
  @Delete('landmarks/:id')
  @HttpCode(204)
  removeLandmark(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeLandmark(id);
  }

  @AdminOnly()
  @Get('roads')
  listRoads() {
    return this.service.listRoads();
  }

  @AdminOnly()
  @Post('roads')
  createRoad(@Body() dto: CreateRoadDto) {
    return this.service.createRoad(dto);
  }

  @AdminOnly()
  @Patch('roads/:id')
  updateRoad(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRoadDto) {
    return this.service.updateRoad(id, dto);
  }

  @AdminOnly()
  @Delete('roads/:id')
  @HttpCode(204)
  removeRoad(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeRoad(id);
  }

  @AdminOnly()
  @Get('map-groups')
  listGroups() {
    return this.service.listGroups();
  }

  @AdminOnly()
  @Post('map-groups')
  createGroup(@Body() dto: CreateGroupDto) {
    return this.service.createGroup(dto);
  }
}

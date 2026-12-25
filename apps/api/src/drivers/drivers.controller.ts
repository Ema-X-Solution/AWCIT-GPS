import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { Actor } from '../common/vehicle-scope';
import { DriversQuery, SaveDriverDto } from './drivers.dto';
import { DriversService } from './drivers.service';

type Authed = { user: Actor };

/**
 * The drivers screen. An account reads the drivers of the vehicles shared with it; changing it is the administrator's, so the writes carry the guard and the reads do not.
 * The controller parses and delegates; the queries and the rules live in the service.
 */
@Controller('drivers')
export class DriversController {
  constructor(private readonly service: DriversService) {}

  @Get()
  list(@Req() req: Authed, @Query() query: DriversQuery) {
    return this.service.listFor(req.user, query);
  }

  @Get(':id')
  one(@Req() req: Authed, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.getFor(req.user, id);
  }

  @AdminOnly()
  @Post()
  create(@Body() dto: SaveDriverDto) {
    return this.service.create(dto);
  }

  @AdminOnly()
  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveDriverDto) {
    return this.service.update(id, dto);
  }

  /** 204: a delete has nothing to return. */
  @AdminOnly()
  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }
}

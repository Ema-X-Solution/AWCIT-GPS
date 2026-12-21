import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { DriversQuery, SaveDriverDto } from './drivers.dto';
import { DriversService } from './drivers.service';

/**
 * The drivers screen. Reading it is open to every signed-in account, like the rest of the fleet
 * screens; changing it is the administrator's, so the writes carry the guard and the reads do not.
 * The controller parses and delegates; the queries and the rules live in the service.
 */
@Controller('drivers')
export class DriversController {
  constructor(private readonly service: DriversService) {}

  @Get()
  list(@Query() query: DriversQuery) {
    return this.service.list(query);
  }

  @Get(':id')
  one(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id);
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

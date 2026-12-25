import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { AdminOnly } from '../auth/auth.guard';
import { Actor } from '../common/vehicle-scope';
import { SaveGprsTemplateDto, TemplatesQuery } from './gprs-templates.dto';
import { GprsTemplatesService } from './gprs-templates.service';

type Authed = { user: Actor };

/**
 * The saved command texts. Any other account reads only the ones kept for a device on its own
 * vehicles; changing them is the administrator's, the same split the devices screen uses.
 */
@Controller('commands/templates')
export class GprsTemplatesController {
  constructor(private readonly service: GprsTemplatesService) {}

  /** Declared before `:id` so a literal path is never read as an id. */
  @Get()
  list(@Req() req: Authed, @Query() query: TemplatesQuery) {
    return this.service.list(req.user, query);
  }

  @AdminOnly()
  @Post()
  create(@Body() dto: SaveGprsTemplateDto, @Req() req: Authed) {
    return this.service.create(dto, req.user);
  }

  @AdminOnly()
  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveGprsTemplateDto) {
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

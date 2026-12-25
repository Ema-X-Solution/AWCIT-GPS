import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { AdminOnly, Public } from '../auth/auth.guard';
import { CreateShareDto, SharesQuery, UpdateShareDto } from './shares.dto';
import { SharesService } from './shares.service';

@Controller()
export class SharesController {
  constructor(private readonly service: SharesService) {}

  @AdminOnly()
  @Get('shares')
  list(@Query() query: SharesQuery) {
    return this.service.list(query.vehicleId, query.q);
  }

  @AdminOnly()
  @Post('shares')
  create(@Body() dto: CreateShareDto) {
    return this.service.create(dto);
  }

  @AdminOnly()
  @Post('vehicles/:id/shares')
  createForVehicle(@Param('id', ParseUUIDPipe) vehicleId: string, @Body() dto: CreateShareDto) {
    return this.service.createForVehicle(vehicleId, dto);
  }

  @AdminOnly()
  @Patch('shares/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateShareDto) {
    return this.service.update(id, dto);
  }

  @AdminOnly()
  @Delete('shares/:id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }

  @Public()
  @Get('public/shares/:token')
  open(@Param('token') token: string) {
    return this.service.open(token);
  }

  /**
   * The ticket the public page opens its live socket with. POST, not GET: a ticket is a credential and
   * does not belong in a URL that a browser, a proxy log or a shared history would keep.
   */
  @Public()
  @Post('public/shares/:token/ws-ticket')
  @HttpCode(200)
  wsTicket(@Param('token') token: string) {
    return this.service.wsTicket(token);
  }
}

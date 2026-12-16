import { Body, Controller, Get, Param, Patch, Req } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { AdminOnly } from '../auth/auth.guard';
import { OperationalStatus, ProtocolActivationService } from './protocol-activation.service';

export class SetProtocolStatusDto {
  @IsIn(['active', 'suspended'])
  status!: OperationalStatus;

  /** Why. Stored with the change and shown next to it. */
  @IsOptional() @IsString() @MaxLength(500)
  reason?: string;

  /** Required to suspend a protocol that has devices on it. */
  @IsOptional() @IsBoolean()
  confirm?: boolean;
}

/**
 * The protocol administration screen's API.
 *
 * Admin only, and narrow on purpose: it reads the facts and switches a protocol on or off. It cannot
 * change a decoder, a route, a port or an identity rule - those are the protocol's manifest in the
 * repository - and it cannot open a port or touch Docker. An activation the infrastructure cannot
 * support is refused with the reason.
 */
@AdminOnly()
@Controller('protocol-activation')
export class ProtocolActivationController {
  constructor(private readonly service: ProtocolActivationService) {}

  @Get()
  list() {
    return this.service.list();
  }

  @Get(':id/history')
  history(@Param('id') id: string) {
    return this.service.history(id);
  }

  @Patch(':id')
  set(
    @Param('id') id: string,
    @Body() dto: SetProtocolStatusDto,
    @Req() req: { user: { sub: string; email?: string; role?: string } },
  ) {
    this.service.assertAdmin(req.user?.role);
    return this.service.setStatus(id, dto.status, { id: req.user.sub, email: req.user.email }, {
      reason: dto.reason ?? null,
      confirm: dto.confirm === true,
    });
  }
}

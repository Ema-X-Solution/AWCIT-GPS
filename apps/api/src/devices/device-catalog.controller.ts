import { Controller, Get, Query } from '@nestjs/common';
import { CatalogPage, DeviceCatalogService } from './device-catalog.service';

/**
 * The device catalog, for the activation screen.
 *
 * Open to any signed-in user rather than admin-only, unlike the device list: choosing which model a
 * tracker is does not read anyone's data, and an installer registering a device should not need the
 * admin role to find it in the list. Nothing here is written.
 */
@Controller('device-catalog')
export class DeviceCatalogController {
  constructor(private readonly service: DeviceCatalogService) {}

  @Get()
  list(
    @Query('q') q?: string,
    @Query('manufacturer') manufacturer?: string,
    @Query('protocol') protocol?: string,
    @Query('onlyAvailable') onlyAvailable?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ): Promise<CatalogPage> {
    return this.service.page({
      q,
      manufacturer,
      protocol,
      onlyAvailable: onlyAvailable === '1' || onlyAvailable === 'true',
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }
}

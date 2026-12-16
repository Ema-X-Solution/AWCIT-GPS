import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { CatalogPage, CatalogQuery, pageOf } from './device-catalog.logic';
import { ProtocolStatusReader } from './protocol-status.service';

export type { CatalogItem, CatalogPage, CatalogQuery } from './device-catalog.logic';

/**
 * The device catalog: every model the published device list names, and whether a device of it can be
 * registered here today.
 *
 * The list is imported by `scripts/db/import-device-catalog.mjs` and lives in `device_models`. Two
 * facts are read at request time rather than stored on the row, because a stored copy of them would
 * go stale the moment a protocol is switched on:
 *
 *   - availability, which follows from the protocol registry: a model is registrable only when its
 *     protocol is `enabled`, `tested` or `verified` there. A model whose published row names no
 *     protocol is in the catalog and can never be registered;
 *   - the test level, which is the protocol's lifecycle. A model being listed is not a promise:
 *     `tested` means the path was driven end to end on a disposable database, `verified` means a real
 *     device reported through it.
 *
 * The rules themselves are in `device-catalog.logic.ts`, which knows nothing about the server.
 */
@Injectable()
export class DeviceCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly status: ProtocolStatusReader,
  ) {}

  async page(query: CatalogQuery): Promise<CatalogPage> {
    const rows = await this.prisma.deviceModelCatalog.findMany({
      select: { id: true, displayName: true, manufacturer: true, model: true, protocolId: true },
      orderBy: [{ displayName: 'asc' }, { protocolId: 'asc' }],
    });
    // A model whose protocol an operator switched off is listed and marked, not offered: the same
    // dead end as a protocol nobody has run yet.
    const active = await this.status.activeIds();
    return pageOf(rows, query, (protocolId) => active.has(protocolId));
  }
}

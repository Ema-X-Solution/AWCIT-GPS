import { Controller, Get } from '@nestjs/common';
import { PROTOCOLS } from '@awcit/protocols';

/**
 * The protocols a device can be registered as, for the registration dialog.
 *
 * The registry is the source of truth for this list, and it lives on the server: the dashboard asks
 * for it rather than bundling the registry, so a protocol added here needs no dashboard change and
 * the decoder code never ships to a browser. The route is included so the dialog can show what the
 * server will do, but the dialog never sends it back.
 */
@Controller('protocols')
export class ProtocolsController {
  @Get()
  list() {
    return PROTOCOLS.map((entry) => ({
      id: entry.id,
      name: entry.name,
      manufacturer: entry.manufacturer,
      identifierType: entry.identifierType,
      defaultRoute: entry.defaultRoute,
    }));
  }
}

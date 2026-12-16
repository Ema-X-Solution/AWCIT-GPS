import { Controller, Get } from '@nestjs/common';
import { commandSurface, enabledProtocols } from '@awcit/protocols';
import { apiConfig } from '../config/api.config';
import { ProtocolStatusReader } from './protocol-status.service';

/**
 * The protocols a device can be registered as, for the registration dialog.
 *
 * The registry is the source of truth for this list, and it lives on the server: the dashboard asks
 * for it rather than bundling the registry, so a protocol added here needs no dashboard change and
 * the decoder code never ships to a browser. The route is included so the dialog can show what the
 * server will do, but the dialog never sends it back.
 *
 * Only protocols that can actually be registered are listed. The catalog holds every protocol
 * Traccar can decode (269 of them), and offering those in a dropdown would promise support we have
 * not built: a device registered against one of them would be a row that can never report. Each entry
 * carries its lifecycle, its models and the command types it accepts, so the dialog can show what is
 * known about a family without a second request.
 *
 * The command types are the catalog's, and they are named `catalogCommands` because that is all they
 * are: what Traccar's source says a protocol supports. Nothing in this repository sends a command to
 * a device, so `implementedCommands` is empty and `canSendCommands` is false. A UI that showed the
 * catalog list as buttons would offer an action no code path can deliver.
 */
@Controller('protocols')
export class ProtocolsController {
  constructor(private readonly status: ProtocolStatusReader) {}

  @Get()
  async list() {
    const deviceHost = apiConfig.deviceEndpointHost || null;
    // A protocol an operator has switched off is not offered for registration: a device registered
    // against it would be a row that can never report, which is the same dead end as a catalogued
    // protocol. The activation screen is where it can be switched back on.
    const active = await this.status.activeIds();
    return enabledProtocols().filter((entry) => active.has(entry.id)).map((entry) => ({
      id: entry.id,
      name: entry.name,
      manufacturer: entry.manufacturer,
      identifierType: entry.identifierType,
      defaultRoute: entry.defaultRoute,
      lifecycle: entry.lifecycle,
      // Where a device of this protocol points: the activation screen shows the address and this
      // port, and a port a person typed from memory is the one thing that must never be shown.
      listenerPort: entry.listener.port,
      listenerPublic: entry.listener.public,
      // The address a device is pointed at, when the deployment names one; null means "the host the
      // operator is already on", which is the same name in a single-domain deployment.
      deviceHost,
      transports: entry.transports,
      models: entry.models,
      catalogCommands: commandSurface(entry.id).catalog,
      implementedCommands: commandSurface(entry.id).implemented,
      canSendCommands: commandSurface(entry.id).canSend,
    }));
  }
}

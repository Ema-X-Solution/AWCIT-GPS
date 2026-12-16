import { DeviceAdapter } from '@awcit/core';
import { DECODER_MODULES, protocolManifests } from '@awcit/protocols';
import { TeltonikaAdapter } from './teltonika/teltonika.adapter';

/**
 * The decoders this build has, by the key a manifest names.
 *
 * A fixed map, not a lookup: a manifest may only name a decoder that is compiled into the binary, so
 * no file, no database row and no dashboard can make this process import a module of its choosing.
 * Adding a decoder is a code change and a review, which is the point.
 */
const DECODERS: Record<keyof typeof DECODER_MODULES, () => DeviceAdapter> = {
  teltonika: () => new TeltonikaAdapter(),
};

/** TCP port -> adapter, from the manifests of the protocols we decode ourselves. */
export function buildAdapterPorts(basePort: number): Map<number, DeviceAdapter> {
  const ports = new Map<number, DeviceAdapter>();
  for (const manifest of protocolManifests()) {
    if (manifest.decoder !== 'awcit-ingest') continue;
    const key = manifest.decoderModule as keyof typeof DECODER_MODULES | undefined;
    if (!key) throw new Error(`${manifest.id}: decoded by us but names no decoderModule`);
    const make = DECODERS[key];
    if (!make) throw new Error(`${manifest.id}: decoderModule "${key}" has no decoder in this build`);
    // The first protocol on a port owns it; a second one on the same port is a conflict the registry
    // already reports, and binding twice would only fail at listen time with a worse message.
    if (!ports.has(manifest.listenerPort)) ports.set(manifest.listenerPort, make());
  }
  // The configured base port is where a device listener always lives, whatever the manifests say: it
  // is the port the client was given, and it must exist even before the first manifest names it.
  if (!ports.has(basePort)) ports.set(basePort, new TeltonikaAdapter());
  return ports;
}

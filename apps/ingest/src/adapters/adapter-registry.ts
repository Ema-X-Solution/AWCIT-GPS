import { DeviceAdapter } from '@awcit/core';
import { DECODER_MODULES, ProtocolManifest, protocolManifests } from '@awcit/protocols';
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

/** One listener this process must open: the port to bind and the decoder that answers on it. */
export interface ListenerTarget {
  /** The port to bind. `0` asks the kernel for a free one, which is what a test run uses. */
  port: number;
  adapter: DeviceAdapter;
  /** The protocol that owns this listener, for the startup log and for tests. */
  protocol: string;
}

/**
 * Whether a manifest may open a listener at all.
 *
 * Two things are checked, and neither of them is the operational switch: a protocol we have never
 * run (`catalogued`) has no listener, because opening a port for a decoder nobody has exercised is
 * how an unproven protocol starts receiving devices. Whether an admin has switched the protocol on
 * for the fleet is a separate decision, held in the database and enforced when a device connects -
 * not by quietly leaving a port closed, which a person cannot see from the dashboard.
 *
 * `public` is deliberately not consulted: it says whether the port is published to the internet, and
 * a protocol that is reachable only inside the network still needs its listener.
 */
function opensListener(manifest: ProtocolManifest): boolean {
  return manifest.decoder === 'awcit-ingest' && manifest.lifecycle !== 'catalogued';
}

/** The decoder a manifest names, or a refusal naming the manifest that asked for a missing one. */
function decoderFor(manifest: ProtocolManifest): DeviceAdapter {
  const key = manifest.decoderModule as keyof typeof DECODER_MODULES | undefined;
  if (!key) throw new Error(`${manifest.id}: decoded by us but names no decoderModule`);
  const make = DECODERS[key];
  if (!make) throw new Error(`${manifest.id}: decoderModule "${key}" has no decoder in this build`);
  return make();
}

/**
 * The listeners these manifests require, in port order.
 *
 * `basePort` is the port the deployment was told to listen on, and it decides what a fixed port
 * means:
 *
 *  - a real port (`5027`): the manifests own the ports, and the configured port must be one of them.
 *    If another protocol is ours and does not name it, this throws instead of guessing - a device
 *    endpoint that silently does not exist looks exactly like a device that never calls in, and the
 *    second one gets debugged for days.
 *
 * An empty result is not an error: since 2026-12-22 every protocol we carry is decoded by Traccar
 * (Teltonika moved to the gateway on 5027), so a deployment can legitimately have nothing to listen
 * for. The distinction the guard keeps is between "we decode something and the port does not match"
 * (a misconfiguration) and "we decode nothing at all" (the deployment's decision, logged by the
 * caller).
 *  - `0`: the test and lab mode. Every listener asks the kernel for a free port, and no fixed port is
 *    reserved. This is the bug that used to hang a test run: with `INGEST_PORT=0` the registry still
 *    put the manifest's `5027` in the map, so a suite bound a production port, the second listener
 *    hit `EADDRINUSE`, and the listen promise stayed pending forever.
 *
 * Two manifests claiming one port is refused rather than resolved: the first one winning would mean
 * the second protocol's devices reach the wrong decoder, and which one wins would depend on file
 * order.
 */
export function portsFrom(manifests: ProtocolManifest[], basePort: number): ListenerTarget[] {
  const targets: ListenerTarget[] = [];
  const owner = new Map<number, string>();
  for (const manifest of manifests) {
    if (!opensListener(manifest)) continue;
    const claimed = owner.get(manifest.listenerPort);
    if (claimed) {
      throw new Error(
        `port ${manifest.listenerPort} is claimed by both "${claimed}" and "${manifest.id}"; one protocol per port`,
      );
    }
    owner.set(manifest.listenerPort, manifest.id);
    targets.push({
      // In ephemeral mode every listener asks for its own free port; a manifest's fixed port is only
      // bound when the deployment asked for fixed ports.
      port: basePort === 0 ? 0 : manifest.listenerPort,
      adapter: decoderFor(manifest),
      protocol: manifest.id,
    });
  }
  // Nothing to listen for is a state, not a mistake: every manifest in this build may name Traccar as
  // its decoder, and then this process has no device socket at all. A configured port that no
  // protocol of ours names *while other protocols of ours exist* is still refused.
  if (basePort !== 0 && owner.size > 0 && !owner.has(basePort)) {
    throw new Error(
      `nothing listens on the configured device port ${basePort}: no protocol we decode names it ` +
        `(${[...owner.keys()].sort((a, b) => a - b).join(', ') || 'none'})`,
    );
  }
  return targets.sort((a, b) => a.port - b.port || a.protocol.localeCompare(b.protocol));
}

/** The listeners this build's manifests require, for the port the deployment configured. */
export function buildAdapterPorts(basePort: number): ListenerTarget[] {
  return portsFrom(protocolManifests(), basePort);
}

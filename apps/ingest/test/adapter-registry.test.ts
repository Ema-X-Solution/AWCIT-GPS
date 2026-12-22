import { ProtocolManifest, protocolManifests } from '@awcit/protocols';
import { buildAdapterPorts, portsFrom } from '../src/adapters/adapter-registry';
import { DIRECT_TELTONIKA } from './helpers';

/**
 * Which listeners a build opens, from the manifests it ships.
 *
 * Since 2026-12-22 every protocol in this repository is decoded by Traccar (Teltonika moved to the
 * gateway on 5027), so the shipped manifests open nothing at all - that is the first case here. The
 * rest drive the same function with the direct manifest the socket decoder still needs for a
 * rollback, because the rules it enforces are what keeps a device from reaching the wrong decoder.
 */
const GATEWAY = protocolManifests().find((m) => m.id === 'teltonika')!;

describe('adapter registry', () => {
  it('opens no listener when every protocol is decoded by Traccar', () => {
    expect(buildAdapterPorts(5027)).toEqual([]);
    // Ephemeral mode is the same answer, not an error: a test run binds nothing it does not need.
    expect(buildAdapterPorts(0)).toEqual([]);
  });

  it('binds the manifest port when the deployment asks for fixed ports', () => {
    const targets = portsFrom([DIRECT_TELTONIKA], 5027);
    expect(targets).toHaveLength(1);
    expect(targets[0].port).toBe(5027);
    expect(targets[0].protocol).toBe('teltonika');
    expect(targets[0].adapter.protocol).toBe('teltonika');
  });

  it('reserves no fixed port in ephemeral mode', () => {
    const targets = portsFrom([DIRECT_TELTONIKA], 0);
    expect(targets.map((t) => t.port)).toEqual([0]);
    expect(targets.map((t) => t.port)).not.toContain(5027);
  });

  it('refuses a configured port that a protocol we decode does not name', () => {
    expect(() => portsFrom([DIRECT_TELTONIKA], 6000)).toThrow(/nothing listens on the configured device port 6000/);
  });

  it('refuses two protocols claiming one port instead of letting the first win', () => {
    const second: ProtocolManifest = { ...DIRECT_TELTONIKA, id: 'second-family' };
    expect(() => portsFrom([DIRECT_TELTONIKA, second], 5027)).toThrow(/port 5027 is claimed by both/);
  });

  it('opens no listener for a protocol that is still catalogued', () => {
    const catalogued: ProtocolManifest = { ...DIRECT_TELTONIKA, id: 'unproven', lifecycle: 'catalogued', listenerPort: 5004 };
    const targets = portsFrom([DIRECT_TELTONIKA, catalogued], 5027);
    expect(targets.map((t) => t.port)).toEqual([5027]);
  });

  it('opens no listener for a protocol Traccar decodes', () => {
    // The shipped manifest is exactly that case: Traccar decodes it, and this process must not open
    // the port it names.
    const targets = portsFrom([GATEWAY, DIRECT_TELTONIKA], 5027);
    expect(targets.map((t) => t.protocol)).toEqual(['teltonika']);
  });

  it('refuses a manifest that names no decoder this build has', () => {
    const missing: ProtocolManifest = { ...DIRECT_TELTONIKA, id: 'mystery', decoderModule: 'not-built' as never };
    expect(() => portsFrom([missing], 5027)).toThrow(/no decoder in this build/);
  });
});

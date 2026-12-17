import { protocolManifests } from '@awcit/protocols';
import { buildAdapterPorts, portsFrom } from '../src/adapters/adapter-registry';

const ourManifest = protocolManifests().find((m) => m.decoder === 'awcit-ingest')!;

describe('adapter registry', () => {
  it('reserves no fixed port in ephemeral mode', () => {
    const targets = buildAdapterPorts(0);
    expect(targets.length).toBeGreaterThan(0);
    // Every listener asks the kernel for a port; the manifest's 5027 is never bound by a test run.
    expect(targets.map((t) => t.port)).toEqual(targets.map(() => 0));
    expect(targets.map((t) => t.port)).not.toContain(5027);
  });

  it('binds the manifest port when the deployment asks for fixed ports', () => {
    const targets = buildAdapterPorts(5027);
    expect(targets).toHaveLength(1);
    expect(targets[0].port).toBe(5027);
    expect(targets[0].protocol).toBe('teltonika');
    expect(targets[0].adapter.protocol).toBe('teltonika');
  });

  it('refuses a configured port that no protocol we decode names', () => {
    expect(() => buildAdapterPorts(6000)).toThrow(/nothing listens on the configured device port 6000/);
  });

  it('refuses two protocols claiming one port instead of letting the first win', () => {
    const second = { ...ourManifest, id: 'second-family' };
    expect(() => portsFrom([ourManifest, second], 5027)).toThrow(/port 5027 is claimed by both/);
  });

  it('opens no listener for a protocol that is still catalogued', () => {
    const catalogued = { ...ourManifest, id: 'unproven', lifecycle: 'catalogued' as const, listenerPort: 5004 };
    const targets = portsFrom([ourManifest, catalogued], 5027);
    expect(targets.map((t) => t.port)).toEqual([5027]);
  });

  it('opens no listener for a protocol Traccar decodes', () => {
    const gateway = { ...ourManifest, id: 'gateway-family', decoder: 'traccar' as const, listenerPort: 5023, decoderModule: undefined };
    const targets = portsFrom([ourManifest, gateway], 5027);
    expect(targets.map((t) => t.protocol)).toEqual(['teltonika']);
  });

  it('refuses a manifest that names no decoder this build has', () => {
    const missing = { ...ourManifest, id: 'mystery', decoderModule: 'not-built' as never };
    expect(() => portsFrom([missing], 5027)).toThrow(/no decoder in this build/);
  });
});

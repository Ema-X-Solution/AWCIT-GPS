import { DECODER_MODULES, protocolManifests, readManifest, validateManifest } from '@awcit/protocols';

/**
 * The manifest rules, as a unit: a protocol definition is a file, and the only thing that may decide
 * how a device is decoded is a decoder compiled into this build.
 */
describe('protocol manifests', () => {
  const base = {
    id: 'demo', name: 'Demo', manufacturer: 'Demo Co', decoder: 'traccar' as const, route: 'gateway' as const,
    listenerPort: 5050, public: false, identifierType: 'imei' as const, lifecycle: 'catalogued' as const,
  };

  it('accepts a catalogued protocol with no notes', () => {
    expect(validateManifest(base)).toEqual([]);
  });

  it('refuses a lifecycle above catalogued without evidence', () => {
    expect(validateManifest({ ...base, lifecycle: 'enabled' }).join(' ')).toContain('needs notes');
  });

  it('refuses a decoder key that is not in this build', () => {
    const problems = validateManifest({ ...base, decoder: 'awcit-ingest', decoderModule: '../../evil' as never });
    expect(problems.join(' ')).toContain('decoderModule');
    // The list is closed: adding a decoder is a code change, not a manifest edit.
    expect(Object.keys(DECODER_MODULES)).toEqual(['teltonika']);
  });

  it('refuses a decoderModule on a protocol Traccar decodes', () => {
    expect(validateManifest({ ...base, decoderModule: 'teltonika' }).join(' ')).toContain('Traccar decodes');
  });

  it('refuses a port that is not a port, and a route that is not a route', () => {
    expect(validateManifest({ ...base, listenerPort: 0 }).join(' ')).toContain('listenerPort');
    expect(validateManifest({ ...base, route: 'sideways' as never }).join(' ')).toContain('route');
  });

  it('reads a manifest, and reports one that cannot be used', () => {
    expect(readManifest(base).manifest?.id).toBe('demo');
    expect(readManifest('nope').problems.length).toBeGreaterThan(0);
  });

  it('loads exactly the protocols this repository ships, with their files', () => {
    const manifests = protocolManifests();
    expect(manifests.map((m) => m.id).sort()).toEqual(['gt06', 'teltonika']);
    // The two promised ports are in the files, not in a component.
    expect(manifests.find((m) => m.id === 'teltonika')!.listenerPort).toBe(5027);
    expect(manifests.find((m) => m.id === 'gt06')!.listenerPort).toBe(5023);
    for (const manifest of manifests) expect(validateManifest(manifest)).toEqual([]);
  });
});

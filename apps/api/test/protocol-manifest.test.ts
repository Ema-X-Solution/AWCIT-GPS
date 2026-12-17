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
    // Three protocols proven in the lab, and the eight of the batch behind them: a manifest that is
    // present is a definition, and being present switches nothing on - every one of the eight is
    // catalogued, not public, and absent from what this deployment publishes.
    expect(manifests.map((m) => m.id).sort()).toEqual([
      'enfora', 'gl100', 'gl200', 'gps103', 'gt06', 'meiligao', 't55', 'teltonika', 'tk103', 'totem', 'xexun',
    ]);
    const gl200 = manifests.find((m) => m.id === 'gl200')!;
    expect(gl200.listenerPort).toBe(5004);
    expect(gl200.lifecycle).toBe('tested');
    expect(gl200.public).toBe(false);
    for (const id of ['enfora', 'gl100', 'gps103', 'meiligao', 't55', 'tk103', 'totem', 'xexun']) {
      const draft = manifests.find((m) => m.id === id)!;
      expect({ id, lifecycle: draft.lifecycle, public: draft.public }).toEqual({ id, lifecycle: 'catalogued', public: false });
    }
    // The two promised ports are in the files, not in a component.
    expect(manifests.find((m) => m.id === 'teltonika')!.listenerPort).toBe(5027);
    expect(manifests.find((m) => m.id === 'gt06')!.listenerPort).toBe(5023);
    for (const manifest of manifests) expect(validateManifest(manifest)).toEqual([]);
  });

  it('refuses a decoder key that only exists on the prototype chain', () => {
    // `in` used to accept these: every object has them, none of them is a decoder.
    for (const key of ['constructor', 'toString', 'hasOwnProperty']) {
      const problems = validateManifest({ ...base, decoder: 'awcit-ingest', route: 'direct', decoderModule: key as never });
      expect(problems.join(' ')).toContain('decoderModule');
    }
  });

  it('treats a field of spaces as a missing field', () => {
    expect(validateManifest({ ...base, name: '   ' }).join(' ')).toContain('name is required');
    expect(validateManifest({ ...base, lifecycle: 'enabled', notes: '  ' }).join(' ')).toContain('needs notes');
  });

  it('refuses a decoder of ours on the gateway route, and Traccar on the direct one', () => {
    const ours = { ...base, decoder: 'awcit-ingest' as const, decoderModule: 'teltonika' as const, route: 'gateway' as const };
    expect(validateManifest(ours).join(' ')).toContain('must use the direct route');
    const theirs = { ...base, route: 'direct' as const };
    expect(validateManifest(theirs).join(' ')).toContain('must use the gateway route');
  });

  it('needs structured evidence for verified, and only a physical device counts', () => {
    const verified = { ...base, route: 'direct' as const, decoder: 'awcit-ingest' as const, decoderModule: 'teltonika' as const, lifecycle: 'verified' as const, notes: 'proven' };
    expect(validateManifest(verified).join(' ')).toContain('structured evidence');

    const simulator = {
      ...verified,
      evidence: { deviceRef: 'IMEI 1', testedAt: '2026-12-15', result: 'positions arrived', kind: 'simulator' as const },
    };
    expect(validateManifest(simulator).join(' ')).toContain('physical evidence');

    const physical = { ...simulator, evidence: { ...simulator.evidence, kind: 'physical' as const } };
    expect(validateManifest(physical)).toEqual([]);
  });

  it('refuses a date that is not on the calendar', () => {
    const withDate = (testedAt: string) =>
      validateManifest({
        ...base,
        route: 'direct' as const,
        decoder: 'awcit-ingest' as const,
        decoderModule: 'teltonika' as const,
        lifecycle: 'verified' as const,
        notes: 'proven',
        evidence: { deviceRef: 'IMEI 1', testedAt, result: 'positions arrived', kind: 'physical' as const },
      }).join(' ');

    // Impossible dates a regex happily accepts.
    expect(withDate('2026-02-31')).toContain('real YYYY-MM-DD');
    expect(withDate('2025-02-29')).toContain('real YYYY-MM-DD');
    expect(withDate('2026-13-01')).toContain('real YYYY-MM-DD');
    expect(withDate('2026-04-31')).toContain('real YYYY-MM-DD');
    expect(withDate('2026-12-15T00:00:00Z')).toContain('real YYYY-MM-DD');
    // Leap years: 2024 and 2000 have a 29 February, 1900 and 2100 do not.
    expect(withDate('2024-02-29')).not.toContain('real YYYY-MM-DD');
    expect(withDate('2000-02-29')).not.toContain('real YYYY-MM-DD');
    expect(withDate('1900-02-29')).toContain('real YYYY-MM-DD');
    expect(withDate('2100-02-29')).toContain('real YYYY-MM-DD');
    expect(withDate('2026-12-15')).not.toContain('real YYYY-MM-DD');
  });
})

import { allocatePorts, DEFAULT_BAND, DEFAULT_RESERVED_PORTS } from '@awcit/protocols';

/**
 * Which port a batch gets, and when it gets none.
 *
 * The rules are the ones that keep two protocols off one port: a reserved number is never handed out,
 * an enabled protocol's port belongs to it, a port another service on the host listens on is not free,
 * and two protocols in one batch asking for one number is a conflict rather than a second assignment.
 * Every one of these is invisible if you read a single manifest, which is why the allocator is one
 * function with its own tests instead of a line in the generator.
 */
describe('port allocation for a batch', () => {
  it('gives each protocol its catalog port when the band is clear', () => {
    const { ports, conflicts } = allocatePorts([
      { id: 'gps103', preferred: 5001 },
      { id: 'tk103', preferred: 5002 },
    ]);
    expect(conflicts).toEqual([]);
    expect(ports).toEqual({ gps103: 5001, tk103: 5002 });
  });

  it('never hands out a port reserved for another protocol', () => {
    const { ports, conflicts } = allocatePorts([{ id: 'tk103', preferred: 5004 }]);
    expect(ports).toEqual({});
    expect(conflicts[0]).toMatchObject({ id: 'tk103', port: 5004 });
    expect(conflicts[0].reason).toContain('reserved for gl200');
  });

  it('lets the protocol a port is reserved for claim it', () => {
    // A reservation is a fact with an owner: reserving 5004 for GL200 must not stop GL200 itself.
    const { ports, conflicts } = allocatePorts([{ id: 'gl200', preferred: 5004 }]);
    expect(conflicts).toEqual([]);
    expect(ports).toEqual({ gl200: 5004 });
  });

  it('still refuses a reservation with no owner to anyone', () => {
    const { ports, conflicts } = allocatePorts([{ id: 'gl200', preferred: 5004 }], { reserved: [5004] });
    expect(ports).toEqual({});
    expect(conflicts[0].reason).toContain('reserved');
  });

  it('refuses a port an enabled protocol already owns', () => {
    const { ports, conflicts } = allocatePorts([{ id: 'tk103', preferred: 5001 }], {
      taken: [{ protocol: 'gps103', port: 5001 }],
    });
    expect(ports).toEqual({});
    expect(conflicts[0].reason).toContain('gps103');
  });

  it('reports a reserved port as reserved even when a protocol also owns it', () => {
    const { conflicts } = allocatePorts([{ id: 'tk103', preferred: 5023 }], {
      taken: [{ protocol: 'gt06', port: 5023 }],
    });
    expect(conflicts[0].reason).toContain('reserved for gt06');
  });

  it('refuses a port another service on the host listens on', () => {
    const { ports, conflicts } = allocatePorts([{ id: 'gps103', preferred: 5001 }], { hostPorts: [5001] });
    expect(ports).toEqual({});
    expect(conflicts[0].reason).toContain('another service');
  });

  it('refuses a port outside the band instead of quietly widening it', () => {
    const { ports, conflicts } = allocatePorts([{ id: 'gps103', preferred: 4001 }], { band: DEFAULT_BAND });
    expect(ports).toEqual({});
    expect(conflicts[0].reason).toContain('outside the band');
  });

  it('reports the second protocol when two in one batch want the same port', () => {
    const { ports, conflicts } = allocatePorts([
      { id: 'gps103', preferred: 5001 },
      { id: 'tk103', preferred: 5001 },
    ]);
    expect(ports).toEqual({ gps103: 5001 });
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ id: 'tk103', port: 5001 });
    expect(conflicts[0].reason).toContain('also claimed by gps103');
  });

  it('says a protocol with no listener has no port to allocate', () => {
    const { ports, conflicts } = allocatePorts([{ id: 'orbcomm', preferred: 0 }]);
    expect(ports).toEqual({});
    expect(conflicts[0].reason).toContain('does not listen');
  });

  it('keeps allocating the rest of a batch when one entry conflicts', () => {
    const { ports, conflicts } = allocatePorts(
      [
        { id: 'tk103', preferred: 5004 },
        { id: 'gps103', preferred: 5001 },
        { id: 'tk103', preferred: 5002 },
      ],
      { taken: [{ protocol: 'gt06', port: 5023 }] },
    );
    expect(ports).toEqual({ gps103: 5001, tk103: 5002 });
    expect(conflicts.map((c) => c.id)).toEqual(['tk103']);
  });
});

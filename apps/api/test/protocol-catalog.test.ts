import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  PROTOCOLS,
  TRACCAR_CATALOG,
  TRACCAR_CATALOG_VERSION,
  awcitTransportsFor,
  commandSurface,
  enabledProtocols,
  portInventory,
  protocolById,
  protocolForRegistration,
  resolveModel,
  traccarProtocolOf,
  validateRegistry,
} from '@awcit/protocols';

/**
 * The catalog is a fact about Traccar and the registry is what we decided about it. These tests hold
 * the two apart and hold both to the pinned version, because every one of these numbers is a claim
 * about another system that nobody re-reads by hand.
 */
describe('the protocol catalog', () => {
  const repoRoot = path.resolve(__dirname, '../../..');
  const tsv = readFileSync(path.join(repoRoot, 'docs/protocols/traccar-6.18.1-protocols.tsv'), 'utf8').trim().split('\n');
  const rows = tsv.slice(1).map((line) => line.split('\t'));

  it('is the pinned Traccar version, and says so', () => {
    expect(TRACCAR_CATALOG_VERSION).toBe('6.18.1');
  });

  it('matches the checked-in table row for row', () => {
    // A catalog edited by hand, or a table regenerated without the module, is the drift this catches.
    const yes = (v: string) => v === 'yes';
    const expected = rows.map(([id, port, tcp, udp, http, outbound, data, text]) => ({
      id,
      port: Number(port),
      transport: { tcp: yes(tcp), udp: yes(udp), http: yes(http), outbound: yes(outbound) },
      commands: { data: data ? data.split(' ') : [], text: text ? text.split(' ') : [] },
    }));
    expect(TRACCAR_CATALOG).toEqual(expected);
  });

  it('holds every protocol the pinned version registers, with unique ids and ports', () => {
    expect(TRACCAR_CATALOG).toHaveLength(269);
    expect(new Set(TRACCAR_CATALOG.map((e) => e.id)).size).toBe(269);
    const ports = TRACCAR_CATALOG.filter((e) => e.port > 0).map((e) => e.port);
    expect(new Set(ports).size).toBe(ports.length);
  });

  it('keeps the lifecycle apart from whether an operator switched the protocol on', () => {
    const byLifecycle = PROTOCOLS.reduce<Record<string, number>>((acc, p) => {
      acc[p.lifecycle] = (acc[p.lifecycle] ?? 0) + 1;
      return acc;
    }, {});
    // All three protocols this repository ships are tested in the lab. What that buys them is
    // technical eligibility - a device may be registered against them - and nothing more: whether a
    // protocol is actually switched on is the operator's decision, held in the database, not here.
    // 266 of the 269 protocols in Traccar's catalog have no manifest here; the three this repository
    // ships are all tested.
    expect(byLifecycle).toEqual({ catalogued: 266, tested: 3 });
    expect(PROTOCOLS.filter((p) => p.enabled).map((p) => p.id).sort()).toEqual(['gl200', 'gt06', 'teltonika']);
    expect(PROTOCOLS.filter((p) => p.lifecycle === 'verified')).toEqual([]);
  });

  it('has a registry that is consistent with itself', () => {
    expect(validateRegistry()).toEqual([]);
  });

  it('keeps the two promised ports exactly where they are', () => {
    const teltonika = protocolById('teltonika')!;
    // The port does not move (2026-12-22): Traccar listens on 5027 now, so the client's devices keep
    // the address and the port they were configured with, and only who decodes them changed.
    expect(teltonika.listener).toEqual({ kind: 'traccar', port: 5027, public: true });
    expect(teltonika.defaultRoute).toBe('gateway');
    expect(teltonika.decoder).toBe('traccar');
    // `tested`, not `verified`: the path is proven by our simulator through a real Traccar, and the
    // live proof that the two production cars report through the gateway is a post-deployment check.
    expect(teltonika.lifecycle).toBe('tested');

    const gt06 = protocolById('gt06')!;
    expect(gt06.listener).toEqual({ kind: 'traccar', port: 5023, public: true });
    expect(gt06.defaultRoute).toBe('gateway');
    expect(gt06.decoder).toBe('traccar');
    expect(gt06.lifecycle).toBe('tested');
  });

  it('describes its ports from the registry, with no conflict left to discover later', () => {
    const ports = portInventory();
    // Every protocol that can take a device today has a port with an owner: GL200 and GT06 are
    // Traccar's, Teltonika is ours.
    expect(ports.map((p) => [p.protocol, p.port, p.owner])).toEqual([
      ['gl200', 5004, 'traccar'],
      ['gt06', 5023, 'traccar'],
      ['teltonika', 5027, 'traccar'],
    ]);
    // Every enabled port is also the catalog default for that protocol, so a later version of Traccar
    // that moves one of them shows up as a difference rather than as a device that stopped reporting.
    for (const p of ports) expect(protocolById(p.protocol)!.defaultPort).toBe(p.port);
    // No two enabled protocols claim one number, and no enabled port is another protocol's default.
    expect(ports.filter((p) => p.catalogConflicts.length > 0)).toEqual([]);
  });

  it('keeps what Traccar supports apart from what we accept', () => {
    const teltonika = portInventory().find((p) => p.protocol === 'teltonika')!;
    // Traccar's Teltonika server implements tcp and udp, and 5027 is now one of Traccar's own ports:
    // it is declared in the Traccar compose file, not in ours, and we publish it as TCP only.
    expect(teltonika.catalogTransports).toEqual(['tcp', 'udp']);
    // Both are Traccar's now; the compose file publishes the tcp mapping only, and check-ports holds
    // the file to this list.
    expect(teltonika.awcitTransports).toEqual(['tcp', 'udp']);
    expect(teltonika.portSource).toBe('traccar-config');
    // Nothing we decode ourselves can be reached over udp, whatever the catalog says. Since
    // 2026-12-22 no shipped protocol is decoded by us, so this rule has no row to check here; it is
    // still enforced in awcitTransportsFor for the next protocol that is.
    expect(PROTOCOLS.filter((p) => p.decoder === 'awcit-ingest')).toEqual([]);
    // Traccar's own ports are declared in Traccar's config, not in our compose file.
    const gt06 = portInventory().find((p) => p.protocol === 'gt06')!;
    expect(gt06.portSource).toBe('traccar-config');
  });

  it('does not present catalogued command types as commands we can send', () => {
    const surface = commandSurface('teltonika');
    // Traccar's source lists these; nothing in this repository sends any of them.
    expect(surface.catalog.data.length + surface.catalog.text.length).toBeGreaterThan(0);
    expect(surface.implemented).toEqual({ data: [], text: [] });
    expect(surface.canSend).toBe(false);
    for (const entry of enabledProtocols()) {
      expect(commandSurface(entry.id).canSend).toBe(false);
    }
  });

  it('refuses a protocol that is only catalogued, and takes the three it tests', () => {
    // `gt02` is one of the 266 protocols in Traccar's catalog that this repository has no manifest
    // for: a device registered against it would be a row nothing here decodes.
    expect(protocolForRegistration('gt02')).toMatchObject({ ok: false, reason: 'not-enabled' });
    expect(protocolForRegistration('not-a-protocol')).toEqual({ ok: false, reason: 'unknown' });
    expect(protocolForRegistration('gl200')).toMatchObject({ ok: true, entry: { defaultRoute: 'gateway' } });
    expect(protocolForRegistration('gt06')).toMatchObject({ ok: true, entry: { defaultRoute: 'gateway' } });
  });

  it('says where a model belongs, and refuses one that belongs to another protocol', () => {
    expect(resolveModel('gt06', 'GT06N')).toMatchObject({ status: 'known' });
    expect(resolveModel('gt06', ' gt06n ')).toMatchObject({ status: 'known' });
    expect(resolveModel('gt06', 'FMB920')).toEqual({ status: 'belongs-to-another-protocol', protocol: 'teltonika' });
    // The catalog knows a few models per family, not every variant: an unknown one is not an error.
    expect(resolveModel('gt06', 'GT06X-9')).toEqual({ status: 'unknown-to-catalog' });
  });

  it('names the protocol Traccar reports for every protocol we accept', () => {
    // The ingest compares Traccar's reported protocol against the device row's `protocol` directly,
    // which is only sound while our id is Traccar's id. This is that assumption, checked.
    for (const entry of PROTOCOLS.filter((p) => p.decoder === 'traccar')) {
      expect(traccarProtocolOf(entry.id)).toBe(entry.id);
    }
  });

  it('lists only protocols that can take a device for the registration dialog', () => {
    // The dialog offers what the registry can register, which is now all three. A protocol an operator
    // has suspended is still listed here - the screen says why it cannot be used today, and that
    // answer comes from the database, not from this list.
    expect(enabledProtocols().map((p) => p.id).sort()).toEqual(['gl200', 'gt06', 'teltonika']);
  });
});

import { pageOf } from '../src/devices/device-catalog.logic';

/**
 * The catalog's rules, held apart from the database.
 *
 * These are the three answers the activation screen depends on and cannot check for itself: whether
 * a model can be registered today, why it cannot when it cannot, and which protocols a name that is
 * published more than once has to be chosen between. The registry is the real one, so a protocol that
 * is switched off here is switched off everywhere.
 */
// In the order the database returns them: by published name, then by protocol.
const rows = [
  { id: '2', displayName: 'Concox GT02', manufacturer: 'Concox', model: 'GT02', protocolId: 'gt02' },
  { id: '3', displayName: 'Concox GT02', manufacturer: 'Concox', model: 'GT02', protocolId: 'gt06' },
  { id: '5', displayName: 'GPS tracker made in China', manufacturer: null, model: 'GPS tracker made in China', protocolId: null },
  { id: '6', displayName: 'Queclink GV300', manufacturer: 'Queclink', model: 'GV300', protocolId: 'gl200' },
  { id: '4', displayName: 'Sucre Lee SL22', manufacturer: null, model: 'Sucre Lee SL22', protocolId: 'gt06' },
  { id: '1', displayName: 'Teltonika FMB920', manufacturer: 'Teltonika', model: 'FMB920', protocolId: 'teltonika' },
];

const page = (query: Parameters<typeof pageOf>[1] = {}) => pageOf(rows, query);

describe('the device catalog', () => {
  const all = () => page({ limit: 200 });

  it('marks a model registrable only when its protocol can take a device today', async () => {
    const { items } = all();
    const byId = new Map(items.map((i) => [i.id, i]));
    // teltonika is verified, gt06 is tested: both can register a device.
    expect(byId.get('1')).toMatchObject({ available: true, unavailableReason: null, testLevel: 'verified' });
    expect(byId.get('3')).toMatchObject({ available: true, testLevel: 'tested' });
    // gt02 is in the catalog and has never been switched on here.
    expect(byId.get('2')).toMatchObject({ available: false, unavailableReason: 'not-enabled', testLevel: 'catalogued' });
    expect(byId.get('6')).toMatchObject({ available: false, unavailableReason: 'not-enabled' });
  });

  it('says why an unlinked model cannot be registered, instead of hiding it', async () => {
    const { items } = all();
    const unlinked = items.find((i) => i.id === '5')!;
    expect(unlinked).toMatchObject({ available: false, unavailableReason: 'no-protocol', protocolId: null, testLevel: null });
    // It is still in the list: a published device nobody can activate is a fact worth showing.
    expect(items).toHaveLength(rows.length);
  });

  it('carries every protocol a name is published under, so the operator has to choose one', async () => {
    const { items } = all();
    const gt02 = items.find((i) => i.id === '2')!;
    const gt06 = items.find((i) => i.id === '3')!;
    expect(gt02.alsoPublishedUnder).toEqual([{ protocolId: 'gt06', available: true }]);
    expect(gt06.alsoPublishedUnder).toEqual([{ protocolId: 'gt02', available: false }]);
    // A name published once carries nothing extra.
    expect(items.find((i) => i.id === '1')!.alsoPublishedUnder).toEqual([]);
  });

  it('searches the model, the company and the protocol in one box', async () => {
    expect((page({ q: 'fmb920' })).items.map((i) => i.id)).toEqual(['1']);
    // Every device of a protocol answers to the protocol's name, not only the ones whose own name
    // happens to contain it: Sucre Lee SL22 is a Concox GT06 device.
    expect((page({ q: 'concox' })).items.map((i) => i.id).sort()).toEqual(['2', '3', '4']);
    // The protocol's display name, not only its id.
    // Both Concox GT06 devices answer: the name of the protocol is enough, whoever makes the device.
    expect((page({ q: 'concox gt06' })).items.map((i) => i.id)).toEqual(['3', '4']);
    expect((page({ q: 'queclink' })).items.map((i) => i.id)).toEqual(['6']);
  });

  it('filters without changing what the facets say about the whole catalog', async () => {
    const available = page({ onlyAvailable: true });
    expect(available.items.map((i) => i.id)).toEqual(['3', '4', '1']);
    expect(available.total).toBe(3);
    // The facets count every row, so a filter cannot make the catalog look smaller than it is.
    expect(available.facets.available).toBe(3);
    expect(available.facets.withoutProtocol).toBe(1);
    expect(available.facets.unresolvedManufacturer).toBe(2);
    expect(available.facets.manufacturers).toEqual([
      { name: 'Concox', count: 2 },
      { name: 'Queclink', count: 1 },
      { name: 'Teltonika', count: 1 },
    ]);
    expect(available.facets.protocols).toContainEqual({ id: 'gt06', name: 'Concox GT06', count: 2, available: true });
    expect(available.facets.protocols).toContainEqual({ id: 'gt02', name: 'gt02', count: 1, available: false });
  });

  it('pages a result set without losing the total', async () => {
    const first = page({ limit: 2, offset: 0 });
    const second = page({ limit: 2, offset: 2 });
    expect(first.total).toBe(rows.length);
    expect(first.items.map((i) => i.id)).toEqual(['2', '3']);
    expect(second.items.map((i) => i.id)).toEqual(['5', '6']);
  });
});

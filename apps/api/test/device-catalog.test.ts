import { PublishedModelRow, pageOf, resolveTypedModel } from '../src/devices/device-catalog.logic';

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

/**
 * What an operator has switched on. GL200 is tested but suspended in the deployment this mirrors, so a
 * model that speaks it is technically eligible and not available - the two answers the activation
 * screen shows side by side.
 */
const ACTIVE = new Set(['gt06', 'teltonika']);
const switchedOn = (protocolId: string) => ACTIVE.has(protocolId);
const page = (query: Parameters<typeof pageOf>[1] = {}) => pageOf(rows, query, switchedOn);

describe('the device catalog', () => {
  const all = () => page({ limit: 200 });

  it('marks a model registrable only when its protocol can take a device today', async () => {
    const { items } = all();
    const byId = new Map(items.map((i) => [i.id, i]));
    // teltonika and gt06 are both tested (no physical device has been shown reporting yet): both can
    // register a device.
    expect(byId.get('1')).toMatchObject({ available: true, unavailableReason: null, testLevel: 'tested' });
    expect(byId.get('3')).toMatchObject({ available: true, testLevel: 'tested' });
    // gt02 is in the catalog and this repository ships no manifest for it.
    expect(byId.get('2')).toMatchObject({ available: false, unavailableReason: 'not-enabled', testLevel: 'catalogued' });
    // GL200 is tested (technically eligible) and suspended by the operator: eligible is not available.
    expect(byId.get('6')).toMatchObject({ available: false, unavailableReason: 'suspended', testLevel: 'tested' });
  });

  it('moves availability with the operator switch, not with the lifecycle', async () => {
    // The same rows, twice: only the operator's decision changes. GL200 being tested is what makes it
    // eligible; being switched on is what makes its models available, and only the second moves this
    // number.
    const suspended = page({ onlyAvailable: true });
    const active = pageOf(rows, { onlyAvailable: true }, () => true);
    expect(suspended.items.map((i) => i.id)).toEqual(['3', '4', '1']);
    expect(active.items.map((i) => i.id)).toEqual(['3', '6', '4', '1']);
    // The gl200 row says the same thing about itself in both runs: tested, and available only in one.
    expect(all().items.find((i) => i.id === '6')).toMatchObject({ testLevel: 'tested', available: false, unavailableReason: 'suspended' });
    expect(pageOf(rows, { limit: 200 }, () => true).items.find((i) => i.id === '6')).toMatchObject({ testLevel: 'tested', available: true, unavailableReason: null });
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
    // The id travels with the protocol: the screen sends the pair, and the api checks the pair.
    expect(gt02.alsoPublishedUnder).toEqual([{ protocolId: 'gt06', modelId: '3', available: true }]);
    expect(gt06.alsoPublishedUnder).toEqual([{ protocolId: 'gt02', modelId: '2', available: false }]);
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

/**
 * The typed-model check, which is what stops a device being registered against the wrong decoder.
 *
 * The cases below are the ones an independent review found passing when they should not: a published
 * name carries its brand ("Teltonika FMB920"), and comparing it to a bare model ("FMB920") made every
 * official name look unknown - and "unknown" is not refused, it is stored as typed.
 */
describe('resolving the model an operator typed', () => {
  const rows: PublishedModelRow[] = [
    { id: 'r1', protocolId: 'teltonika', displayName: 'Teltonika FMB920', model: 'FMB920', manufacturer: 'Teltonika' },
    { id: 'r2', protocolId: 'gt06', displayName: 'Concox GT06N', model: 'GT06N', manufacturer: 'Concox' },
    // The same model name published under two protocols, differing only in case: both relations stay.
    { id: 'r3', protocolId: 'jt808', displayName: 'Gosafe G1C', model: 'G1C', manufacturer: 'GoSafe' },
    { id: 'r4', protocolId: 'gosafe', displayName: 'GoSafe G1C', model: 'G1C', manufacturer: 'GoSafe' },
  ];

  it('knows the bare model and the published name with its brand', () => {
    expect(resolveTypedModel('teltonika', 'FMB920', rows)).toEqual({ status: 'known', id: 'r1', protocolId: 'teltonika' });
    expect(resolveTypedModel('teltonika', 'Teltonika FMB920', rows)).toEqual({ status: 'known', id: 'r1', protocolId: 'teltonika' });
    expect(resolveTypedModel('gt06', 'GT06N', rows)).toEqual({ status: 'known', id: 'r2', protocolId: 'gt06' });
  });

  it('refuses the brand-prefixed name under the wrong protocol', () => {
    // Both of these used to answer "unknown-to-catalog" and were stored as typed.
    expect(resolveTypedModel('gt06', 'Teltonika FMB920', rows)).toEqual({
      status: 'other-protocol', protocolId: 'teltonika', displayName: 'Teltonika FMB920',
    });
    expect(resolveTypedModel('teltonika', 'Concox GT06N', rows)).toEqual({
      status: 'other-protocol', protocolId: 'gt06', displayName: 'Concox GT06N',
    });
  });

  it('never picks between two protocols a name is published under', () => {
    // G1C exists as a jt808 device and as a gosafe one; under any third protocol that is a question.
    expect(resolveTypedModel('khd', 'G1C', rows)).toEqual({ status: 'ambiguous', protocols: ['jt808', 'gosafe'] });
    // Under one of the two it is not ambiguous: that protocol's own row is the answer.
    expect(resolveTypedModel('jt808', 'G1C', rows)).toEqual({ status: 'known', id: 'r3', protocolId: 'jt808' });
  });

  it('leaves a model it has never seen unknown, which the caller stores as typed', () => {
    expect(resolveTypedModel('teltonika', 'FMB9999', rows)).toEqual({ status: 'unknown' });
    expect(resolveTypedModel('teltonika', '   ', rows)).toEqual({ status: 'unknown' });
  });
});

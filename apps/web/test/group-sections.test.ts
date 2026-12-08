import { buildSections } from '../src/components/vehicles/list/groupSections';
import type { Vehicle } from '../src/lib/types';
import type { VehicleGroup } from '../src/lib/use-groups';

const vehicle = (id: string, groupId: string | null, groupName: string | null = null): Vehicle => ({
  id, name: id, plate: null, type: null, speedLimitKmh: 120, lat: null, lon: null, speedKmh: 0,
  heading: null, ignition: false, lastPositionAt: null, status: 'offline', batteryPct: null, address: null,
  groupId, groupName,
});

const group = (id: string, name: string, extra: Partial<VehicleGroup> = {}): VehicleGroup =>
  ({ id, name, memberCount: 0, memberIds: [], ...extra });

const groups = [group('g1', 'الرياض'), group('g2', 'جدة')];
const fleet = [vehicle('a', 'g1'), vehicle('b', 'g1'), vehicle('c', 'g2'), vehicle('d', null)];

describe('buildSections', () => {
  test('one section per group in the api order, the no-group section last', () => {
    const sections = buildSections(fleet, groups, { useServerCounts: false });
    expect(sections.map((s) => s.id)).toEqual(['g1', 'g2', 'none']);
    expect(sections[2].name).toBeNull();
    expect(sections[0].rows.map((v) => v.id)).toEqual(['a', 'b']);
  });

  test('a group whose vehicles all fell to the filter is dropped, not shown empty', () => {
    const sections = buildSections([vehicle('a', 'g1')], groups, { useServerCounts: false });
    expect(sections.map((s) => s.id)).toEqual(['g1']);
  });

  test('the api count is used while it is the truth, the rows otherwise', () => {
    const withCounts = [group('g1', 'الرياض', { matchedCount: 2 }), group('g2', 'جدة', { matchedCount: 1 })];
    expect(buildSections(fleet, withCounts, { useServerCounts: true })[0].count).toBe(2);
    // The search narrows the rows without the api knowing, so the count follows the rows.
    const narrowed = [vehicle('a', 'g1')];
    expect(buildSections(narrowed, withCounts, { useServerCounts: false })[0].count).toBe(1);
  });

  test('a vehicle whose group the api did not list still gets a section instead of vanishing', () => {
    const sections = buildSections([vehicle('x', 'g9', 'الدمام')], groups, { useServerCounts: true });
    expect(sections).toHaveLength(1);
    expect(sections[0]).toMatchObject({ id: 'g9', name: 'الدمام', count: 1 });
  });

  test('no groups at all still lists every vehicle under the no-group section', () => {
    const sections = buildSections([vehicle('a', null)], [], { useServerCounts: false });
    expect(sections.map((s) => s.id)).toEqual(['none']);
  });
});

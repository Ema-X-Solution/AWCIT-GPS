import { tableQuery } from '../src/lib/use-vehicle-table';
import { visibleColumns, DEFAULT_COLUMN_KEYS, TABLE_COLUMNS } from '../src/components/vehicles/table/vehicleColumns';
import { EMPTY_FILTER, VehicleFilter } from '../src/components/vehicles/filter/vehicleFilter';

const filter = (extra: Partial<VehicleFilter> = {}): VehicleFilter => ({ ...EMPTY_FILTER, ...extra });
const request = (f: VehicleFilter) => ({ filter: f, sort: 'name' as const, dir: 'asc' as const, page: 2, pageSize: 100 as const });

describe('the table query', () => {
  test('carries the filter, the sort and the page in the api own names', () => {
    const q = new URLSearchParams(tableQuery(request(filter({ states: ['move', 'idle'], online: 5, offline: 60, group: 'none', q: 'abc' }))));
    expect(q.get('state')).toBe('move,idle');
    expect(q.get('online')).toBe('5');
    expect(q.get('offline')).toBe('60');
    expect(q.get('groupId')).toBe('none');
    expect(q.get('q')).toBe('abc');
    expect(q.get('sort')).toBe('name');
    expect(q.get('dir')).toBe('asc');
    expect(q.get('page')).toBe('2');
    expect(q.get('pageSize')).toBe('100');
  });

  test('leaves out everything the filter does not set', () => {
    const q = new URLSearchParams(tableQuery(request(EMPTY_FILTER)));
    expect([...q.keys()].sort()).toEqual(['dir', 'page', 'pageSize', 'sort']);
  });

  test('extra parameters ride along for the export', () => {
    const q = new URLSearchParams(tableQuery(request(EMPTY_FILTER), { columns: 'name,imei', lang: 'en' }));
    expect(q.get('columns')).toBe('name,imei');
    expect(q.get('lang')).toBe('en');
  });
});

describe('the column catalogue', () => {
  test('opens on the platform five columns', () => {
    expect(DEFAULT_COLUMN_KEYS).toEqual(['name', 'imei', 'online', 'expiresAt', 'lastSeen']);
    expect(visibleColumns([]).map((c) => c.key)).toEqual(DEFAULT_COLUMN_KEYS);
  });

  test('keeps the saved order and drops a key it does not know', () => {
    expect(visibleColumns(['lastSeen', 'nonsense', 'name']).map((c) => c.key)).toEqual(['lastSeen', 'name']);
  });

  test('a column with no data never reaches the table', () => {
    expect(visibleColumns(['vin', 'name']).map((c) => c.key)).toEqual(['name']);
  });

  test('an order saved before the forty columns comes back in the platform order', () => {
    expect(visibleColumns(['name', 'imei', 'online', 'lastSeen', 'simExpires']).map((c) => c.key))
      .toEqual(['name', 'imei', 'online', 'expiresAt', 'lastSeen']);
  });

  test('only the columns the api can sort by carry a sort key', () => {
    const sortable = TABLE_COLUMNS.filter((c) => c.sort).map((c) => c.sort);
    expect(sortable.sort()).toEqual(['group', 'imei', 'lastSeen', 'name', 'plate', 'simExpires', 'speedKmh']);
  });
});

describe('the table time', () => {
  test('is an absolute latin time that reads the same way in both directions', async () => {
    const { formatTableTime } = await import('../src/lib/format');
    const iso = new Date(2026, 11, 8, 4, 47).toISOString();
    expect(formatTableTime(iso)).toBe('08-12-2026 04:47:00');
    expect(formatTableTime('not a date')).toBe('');
  });
});

describe('the table date', () => {
  test('keeps only the day for a column where a time means nothing', async () => {
    const { formatTableDate } = await import('../src/lib/format');
    expect(formatTableDate(new Date(2026, 11, 8, 4, 47).toISOString())).toBe('08-12-2026');
    expect(formatTableDate('nope')).toBe('');
  });
});

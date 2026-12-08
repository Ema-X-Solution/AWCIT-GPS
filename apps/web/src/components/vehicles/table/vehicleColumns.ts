import type { TableSortKey } from '@/lib/types';

/** How a column draws its value. */
export type CellKind = 'text' | 'bool' | 'date' | 'dateOnly' | 'status' | 'speed' | 'percent';

export interface TableColumn {
  /** Also the api's own column key: the export and the saved preferences use the same names. */
  key: string;
  kind: CellKind;
  align: 'start' | 'end';
  /** Only the columns the api can sort by carry one. */
  sort?: TableSortKey;
}

/**
 * The catalogue, in the platform's order, limited to what GET /vehicles/table actually returns.
 * A column the endpoint does not fill is not offered, rather than shown blank.
 */
export const TABLE_COLUMNS: TableColumn[] = [
  { key: 'name', kind: 'text', align: 'start', sort: 'name' },
  { key: 'status', kind: 'status', align: 'start', sort: 'status' },
  { key: 'plate', kind: 'text', align: 'start', sort: 'plate' },
  { key: 'imei', kind: 'text', align: 'start', sort: 'imei' },
  { key: 'group', kind: 'text', align: 'start', sort: 'group' },
  { key: 'online', kind: 'bool', align: 'start' },
  { key: 'lastSeen', kind: 'date', align: 'start', sort: 'lastSeen' },
  { key: 'speed', kind: 'speed', align: 'end', sort: 'speedKmh' },
  { key: 'ignition', kind: 'bool', align: 'start' },
  { key: 'engineStatus', kind: 'text', align: 'start' },
  { key: 'battery', kind: 'percent', align: 'end' },
  { key: 'address', kind: 'text', align: 'start' },
  { key: 'deviceEnabled', kind: 'bool', align: 'start' },
  { key: 'active', kind: 'bool', align: 'start' },
  { key: 'simExpires', kind: 'dateOnly', align: 'start', sort: 'simExpires' },
  { key: 'isExpired', kind: 'bool', align: 'start' },
  { key: 'deviceLastSeen', kind: 'date', align: 'start' },
];

export const COLUMN_KEYS = TABLE_COLUMNS.map((c) => c.key);
export const DEFAULT_COLUMN_KEYS = ['name', 'imei', 'online', 'lastSeen', 'simExpires'];

/** The chosen keys as columns, in the saved order; anything unknown is dropped. */
export function visibleColumns(keys: string[]): TableColumn[] {
  const wanted = keys.length ? keys : DEFAULT_COLUMN_KEYS;
  return wanted.map((key) => TABLE_COLUMNS.find((c) => c.key === key)).filter(Boolean) as TableColumn[];
}

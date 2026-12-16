import { protocolById } from '@awcit/protocols';

/**
 * The catalog's rules, with no server in them.
 *
 * Kept apart from the Nest service on purpose: whether a model can be registered today, why it cannot
 * when it cannot, and which protocols a name published more than once has to be chosen between are
 * decisions a test should be able to hold to without a database or a running app.
 */
export interface CatalogRow {
  id: string;
  displayName: string;
  manufacturer: string | null;
  model: string;
  protocolId: string | null;
}

export interface CatalogItem {
  id: string;
  displayName: string;
  manufacturer: string | null;
  model: string;
  protocolId: string | null;
  protocolName: string | null;
  /** True when a device of this model can be registered today. */
  available: boolean;
  /** Why it cannot be, when it cannot. Null when it can. */
  unavailableReason: 'no-protocol' | 'unknown-protocol' | 'not-enabled' | null;
  /** The protocol's lifecycle: catalogued | enabled | tested | verified. Null when unlinked. */
  testLevel: string | null;
  /** Every protocol this same published name appears under, when it appears under more than one. */
  alsoPublishedUnder: { protocolId: string; available: boolean }[];
}

export interface CatalogQuery {
  q?: string;
  manufacturer?: string;
  protocol?: string;
  onlyAvailable?: boolean;
  limit?: number;
  offset?: number;
}

export interface CatalogPage {
  total: number;
  items: CatalogItem[];
  /** Counts over the whole catalog, not over this page, so the screen can say what it is filtering. */
  facets: {
    manufacturers: { name: string; count: number }[];
    protocols: { id: string; name: string; count: number; available: boolean }[];
    available: number;
    unresolvedManufacturer: number;
    withoutProtocol: number;
  };
}

/** A protocol a device may be registered as today, from the registry rather than from a copy of it. */
export function isRegistrable(protocolId: string): boolean {
  return protocolById(protocolId)?.enabled ?? false;
}

export function countBy(values: string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** One row per protocol, each carrying the other protocols its published name appears under. */
export function buildItems(rows: CatalogRow[]): CatalogItem[] {
  const protocolsByName = new Map<string, string[]>();
  for (const row of rows) {
    const key = row.displayName.toLowerCase();
    const list = protocolsByName.get(key) ?? [];
    if (row.protocolId) list.push(row.protocolId);
    protocolsByName.set(key, list);
  }
  return rows.map((row) => {
    const protocol = row.protocolId ? protocolById(row.protocolId) : undefined;
    const others = (protocolsByName.get(row.displayName.toLowerCase()) ?? []).filter((p) => p !== row.protocolId);
    return {
      id: row.id,
      displayName: row.displayName,
      manufacturer: row.manufacturer,
      model: row.model,
      protocolId: row.protocolId,
      protocolName: protocol?.name ?? null,
      available: Boolean(row.protocolId) && isRegistrable(row.protocolId!),
      unavailableReason: row.protocolId
        ? protocol
          ? isRegistrable(row.protocolId)
            ? null
            : 'not-enabled'
          : 'unknown-protocol'
        : 'no-protocol',
      testLevel: protocol?.lifecycle ?? null,
      alsoPublishedUnder: others.map((protocolId) => ({ protocolId, available: isRegistrable(protocolId) })),
    };
  });
}

export function matches(item: CatalogItem, query: CatalogQuery): boolean {
  if (query.onlyAvailable && !item.available) return false;
  if (query.manufacturer && item.manufacturer !== query.manufacturer) return false;
  if (query.protocol && item.protocolId !== query.protocol) return false;
  const q = (query.q ?? '').trim().toLowerCase();
  if (!q) return true;
  // One box searches the three things an operator knows: the model, the company, the protocol.
  return (
    item.displayName.toLowerCase().includes(q) ||
    (item.manufacturer ?? '').toLowerCase().includes(q) ||
    (item.protocolName ?? '').toLowerCase().includes(q) ||
    (item.protocolId ?? '').toLowerCase().includes(q)
  );
}

/** The facets describe the whole catalog, so a filter never hides how much is behind it. */
export function facetsOf(items: CatalogItem[]): CatalogPage['facets'] {
  return {
    manufacturers: countBy(items.map((i) => i.manufacturer).filter((m): m is string => Boolean(m))).map(([name, count]) => ({ name, count })),
    protocols: countBy(items.map((i) => i.protocolId).filter((p): p is string => Boolean(p))).map(([id, count]) => ({
      id,
      name: protocolById(id)?.name ?? id,
      count,
      available: isRegistrable(id),
    })),
    available: items.filter((i) => i.available).length,
    unresolvedManufacturer: items.filter((i) => !i.manufacturer).length,
    withoutProtocol: items.filter((i) => !i.protocolId).length,
  };
}

/** Filter, page, and describe: what the route answers with. */
export function pageOf(rows: CatalogRow[], query: CatalogQuery): CatalogPage {
  const items = buildItems(rows);
  const facets = facetsOf(items);
  const filtered = items.filter((item) => matches(item, query));
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const offset = Math.max(query.offset ?? 0, 0);
  return { total: filtered.length, items: filtered.slice(offset, offset + limit), facets };
}

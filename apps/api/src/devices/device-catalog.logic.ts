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
  unavailableReason: 'no-protocol' | 'unknown-protocol' | 'not-enabled' | 'suspended' | null;
  /** The protocol's lifecycle: catalogued | enabled | tested | verified. Null when unlinked. */
  testLevel: string | null;
  /**
   * Every other protocol this same published name appears under, with the catalog row for each one.
   *
   * The row id travels with the protocol because they are one choice, not two: "Concox GT02" is a gt02
   * row and a gt06 row, and registering the gt06 device with the gt02 row's id is a device registered
   * against the wrong decoder. The screen sends the pair; the api checks the pair.
   */
  alsoPublishedUnder: { protocolId: string; modelId: string; available: boolean }[];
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

/**
 * Whether an operator has switched a protocol on. Defaults to "yes" so a caller that only has the
 * registry still gets the registry's answer; the server passes the real one from the database.
 */
export type OperationalCheck = (protocolId: string) => boolean;

/** One row per protocol, each carrying the other protocols its published name appears under. */
export function buildItems(rows: CatalogRow[], operationalActive: OperationalCheck = () => true): CatalogItem[] {
  const registrable = (id: string): boolean => isRegistrable(id) && operationalActive(id);
  const rowsByName = new Map<string, { id: string; protocolId: string }[]>();
  for (const row of rows) {
    const key = row.displayName.toLowerCase();
    const list = rowsByName.get(key) ?? [];
    if (row.protocolId) list.push({ id: row.id, protocolId: row.protocolId });
    rowsByName.set(key, list);
  }
  return rows.map((row) => {
    const protocol = row.protocolId ? protocolById(row.protocolId) : undefined;
    const others = (rowsByName.get(row.displayName.toLowerCase()) ?? []).filter((o) => o.id !== row.id);
    return {
      id: row.id,
      displayName: row.displayName,
      manufacturer: row.manufacturer,
      model: row.model,
      protocolId: row.protocolId,
      protocolName: protocol?.name ?? null,
      available: Boolean(row.protocolId) && registrable(row.protocolId!),
      unavailableReason: row.protocolId
        ? protocol
          ? registrable(row.protocolId)
            ? null
            : isRegistrable(row.protocolId)
              ? 'suspended'
              : 'not-enabled'
          : 'unknown-protocol'
        : 'no-protocol',
      testLevel: protocol?.lifecycle ?? null,
      alsoPublishedUnder: others.map((other) => ({
        protocolId: other.protocolId,
        modelId: other.id,
        available: registrable(other.protocolId),
      })),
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
export function facetsOf(items: CatalogItem[], operationalActive: OperationalCheck = () => true): CatalogPage['facets'] {
  return {
    manufacturers: countBy(items.map((i) => i.manufacturer).filter((m): m is string => Boolean(m))).map(([name, count]) => ({ name, count })),
    protocols: countBy(items.map((i) => i.protocolId).filter((p): p is string => Boolean(p))).map(([id, count]) => ({
      id,
      name: protocolById(id)?.name ?? id,
      count,
      available: isRegistrable(id) && operationalActive(id),
    })),
    available: items.filter((i) => i.available).length,
    unresolvedManufacturer: items.filter((i) => !i.manufacturer).length,
    withoutProtocol: items.filter((i) => !i.protocolId).length,
  };
}

/** Filter, page, and describe: what the route answers with. */
export function pageOf(rows: CatalogRow[], query: CatalogQuery, operationalActive: OperationalCheck = () => true): CatalogPage {
  const items = buildItems(rows, operationalActive);
  const facets = facetsOf(items, operationalActive);
  const filtered = items.filter((item) => matches(item, query));
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const offset = Math.max(query.offset ?? 0, 0);
  return { total: filtered.length, items: filtered.slice(offset, offset + limit), facets };
}

/**
 * Where a model string an operator typed belongs, using the published catalog as well as the six
 * models the registry names by hand.
 *
 * The registry's own `resolveModel` only knows the models written down in `packages/protocols`, so a
 * published name - "Teltonika FMB920", which is exactly how the device list spells it - came back
 * "unknown-to-catalog" and passed the check. An operator typing a Teltonika model while registering a
 * gt06 device was therefore not stopped, which is the one mistake the check exists to catch.
 *
 * The comparison ignores case, spaces and punctuation, and it also compares with the brand stripped:
 * "Teltonika FMB920" and "FMB920" are the same device. Stripping only happens for a manufacturer the
 * catalog itself names, so nothing is removed on a hunch.
 */
export interface PublishedModelRow {
  id: string;
  protocolId: string | null;
  displayName: string;
  model: string;
  manufacturer: string | null;
}

export type TypedModelResolution =
  | { status: 'known'; id: string; protocolId: string }
  | { status: 'other-protocol'; protocolId: string; displayName: string }
  | { status: 'ambiguous'; protocols: string[] }
  | { status: 'unknown' };

/** Letters and digits only, lower-cased: "Teltonika FMB920" and "teltonika-fmb920" are one key. */
const modelKey = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Every way an operator might have written this model, brand included and brand stripped. */
export function typedModelKeys(typed: string, rows: PublishedModelRow[]): string[] {
  const whole = modelKey(typed);
  const keys = new Set<string>([whole]);
  const brands = new Set(rows.map((r) => r.manufacturer).filter((m): m is string => Boolean(m)));
  for (const brand of brands) {
    const key = modelKey(brand);
    if (key && whole.startsWith(key) && whole.length > key.length) keys.add(whole.slice(key.length));
  }
  return [...keys];
}

export function resolveTypedModel(
  protocolId: string,
  typed: string | undefined,
  rows: PublishedModelRow[],
): TypedModelResolution {
  const trimmed = (typed ?? '').trim();
  if (!trimmed) return { status: 'unknown' };
  const keys = new Set(typedModelKeys(trimmed, rows));
  const hits = rows.filter((row) => keys.has(modelKey(row.displayName)) || keys.has(modelKey(row.model)));
  if (hits.length === 0) return { status: 'unknown' };

  const own = hits.filter((row) => row.protocolId === protocolId);
  if (own.length > 0) return { status: 'known', id: own[0].id, protocolId };

  // The model exists, under other protocols. One protocol is a mistake to name; several is a question
  // that has no answer here, and guessing which one the operator meant is what this refuses to do.
  const protocols = [...new Set(hits.map((row) => row.protocolId).filter((p): p is string => Boolean(p)))];
  if (protocols.length === 1) return { status: 'other-protocol', protocolId: protocols[0], displayName: hits[0].displayName };
  return { status: 'ambiguous', protocols };
}

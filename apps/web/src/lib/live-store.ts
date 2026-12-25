'use client';
import { useCallback, useEffect, useSyncExternalStore } from 'react';

/**
 * One copy of a list per page.
 *
 * The dashboard used to have a hook per screen, and every component that wanted the vehicles called
 * it: the map, the panel, the table and the dialogs each asked the api for the same list, and each
 * opened its own socket. This is the small shared store that replaces that: the first caller fetches,
 * everyone else reads the same value, and a change reaches all of them at once.
 *
 * It is deliberately not a framework. No provider to wire, no cache keys to register: a key and a
 * fetcher, and the store keeps the rest.
 */

interface Snapshot<T> {
  data: T | undefined;
  loading: boolean;
  failed: boolean;
}

interface Entry<T> {
  snapshot: Snapshot<T>;
  listeners: Set<() => void>;
  inFlight: Promise<T | undefined> | null;
  fetcher: (signal?: AbortSignal) => Promise<T>;
  lastLoadedAt: number;
  timer?: ReturnType<typeof setInterval>;
  refreshMs?: number;
}

/**
 * The store lives on the page's global object, not in this module's scope.
 *
 * The dashboard ships as several chunks, and a module that both the shell and a page import can end
 * up in two of them: two copies of this file, two `entries` maps, and the page reads an empty store
 * right after the shell filled it. Measured on the deployed build: /history asked the api for the
 * fleet twice, the second time 380 ms after the first had answered. One map on `globalThis` makes
 * every copy of this module share one cache.
 */
const STORE_KEY = '__awcit_live_store__';
const globalScope = globalThis as typeof globalThis & { [STORE_KEY]?: Map<string, Entry<unknown>> };
const entries: Map<string, Entry<unknown>> = (globalScope[STORE_KEY] ??= new Map<string, Entry<unknown>>());

function notify<T>(entry: Entry<T>, next: Partial<Snapshot<T>>): void {
  entry.snapshot = { ...entry.snapshot, ...next };
  for (const listener of entry.listeners) listener();
}

function entryFor<T>(key: string, fetcher: (signal?: AbortSignal) => Promise<T>): Entry<T> {
  let entry = entries.get(key) as Entry<T> | undefined;
  if (!entry) {
    entry = {
      snapshot: { data: undefined, loading: false, failed: false },
      listeners: new Set(),
      inFlight: null,
      fetcher,
      lastLoadedAt: 0,
    };
    entries.set(key, entry as Entry<unknown>);
  } else {
    // A later caller may carry a fresher closure (a different query); the newest one wins.
    entry.fetcher = fetcher;
  }
  return entry;
}

/** Reads the shared copy, fetching it once if nobody has yet. */
async function load<T>(entry: Entry<T>, force = false): Promise<T | undefined> {
  if (!force && entry.snapshot.data !== undefined) return entry.snapshot.data;
  if (entry.inFlight) return entry.inFlight;
  notify(entry, { loading: true, failed: false });
  entry.inFlight = (async () => {
    try {
      const data = await entry.fetcher();
      entry.lastLoadedAt = Date.now();
      notify(entry, { data, loading: false, failed: false });
      return data;
    } catch {
      notify(entry, { loading: false, failed: true });
      return entry.snapshot.data;
    } finally {
      entry.inFlight = null;
    }
  })();
  return entry.inFlight;
}

/** The shared copy without a component, for the code that patches it from a socket message. */
export function getResource<T>(key: string): T | undefined {
  return (entries.get(key) as Entry<T> | undefined)?.snapshot.data;
}

/** Replaces the shared copy and tells every screen showing it. */
export function setResource<T>(key: string, data: T): void {
  const entry = entries.get(key) as Entry<T> | undefined;
  if (!entry) return;
  notify(entry, { data, loading: false, failed: false });
}

/** Applies a change to the shared copy in place, the way a pushed update is folded into a list. */
export function patchResource<T>(key: string, update: (prev: T) => T): void {
  const entry = entries.get(key) as Entry<T> | undefined;
  if (!entry || entry.snapshot.data === undefined) return;
  notify(entry, { data: update(entry.snapshot.data) });
}

/** Makes sure a key exists, for the callers that read it outside a component. */
export function ensureResource<T>(key: string, fetcher: (signal?: AbortSignal) => Promise<T>): void {
  entryFor(key, fetcher);
}

/**
 * Reads a key again from outside a component, for the reconnect that missed some pushes.
 *
 * `ifOlderThanMs` is the difference between "the socket came back after a minute" and "the socket
 * finished connecting right after the screen had already read the list": in the second case the data
 * is a second old and reading it again only doubles the first load.
 */
export async function reloadResource<T>(key: string, options: { ifOlderThanMs?: number } = {}): Promise<T | undefined> {
  const entry = entries.get(key) as Entry<T> | undefined;
  if (!entry) return undefined;
  if (options.ifOlderThanMs !== undefined && Date.now() - entry.lastLoadedAt < options.ifOlderThanMs) {
    return entry.snapshot.data;
  }
  return load(entry, true);
}

/** Forgets a key, so the next screen that wants it reads it again. */
export function invalidateResource(key: string): void {
  const entry = entries.get(key);
  if (!entry) return;
  entry.snapshot = { data: undefined, loading: false, failed: false };
  entry.lastLoadedAt = 0;
  for (const listener of entry.listeners) listener();
}

export interface Resource<T> extends Snapshot<T> {
  /** Reads it again from the api, whatever is already in the store. */
  reload: () => Promise<void>;
}

/**
 * The shared copy of one resource, and the call that keeps it fresh.
 *
 * `refreshMs` is for the lists whose *age* matters (a vehicle's «offline» turns true with time, not
 * with a message); everything else is refreshed by the socket or by the screen's own actions.
 */
export function useResource<T>(
  key: string,
  fetcher: (signal?: AbortSignal) => Promise<T>,
  options: { refreshMs?: number } = {},
): Resource<T> {
  const entry = entryFor(key, fetcher);

  const subscribe = useCallback((listener: () => void) => {
    entry.listeners.add(listener);
    return () => { entry.listeners.delete(listener); };
  }, [entry]);

  const snapshot = useSyncExternalStore(subscribe, () => entry.snapshot, () => entry.snapshot);

  useEffect(() => {
    if (entry.snapshot.data === undefined && !entry.inFlight) void load(entry);
  }, [entry]);

  // One interval per key, however many screens asked for it.
  useEffect(() => {
    if (!options.refreshMs) return undefined;
    entry.refreshMs = options.refreshMs;
    if (!entry.timer) {
      entry.timer = setInterval(() => {
        // A hidden tab is not drawing anything: the tick waits until it is looked at again.
        if (typeof document !== 'undefined' && document.hidden) return;
        void load(entry, true);
      }, options.refreshMs);
    }
    return undefined;
  }, [entry, options.refreshMs]);

  const reload = useCallback(async () => { await load(entry, true); }, [entry]);

  return { ...snapshot, reload };
}

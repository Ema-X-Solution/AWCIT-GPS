import { api } from './api';

/**
 * The device catalogue, read once and kept for the session.
 *
 * It is a list of models and protocols that changes when the server's catalogue is re-imported, not
 * between two clicks. The activation screen, the device dialog and the vehicle dialog each asked for
 * it again on every open; this keeps one answer per query.
 */
const TTL_MS = 10 * 60_000;

const cache = new Map<string, { at: number; value: unknown }>();

export async function deviceCatalog<T>(path: string): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
  const value = await api<T>(path);
  cache.set(path, { at: Date.now(), value });
  return value;
}

/** Drops the kept catalogue, for the screen that just imported a new one. */
export function clearDeviceCatalog(): void {
  cache.clear();
}

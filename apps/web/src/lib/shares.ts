/** One share link, as the sharing screen draws it. */
export interface Share {
  id: string;
  name: string;
  description: string | null;
  emails: string | null;
  /** The plaintext token and its path, answered once at creation; null on every later read,
   * because the api stores only the token's hash and cannot rebuild the link. */
  token: string | null;
  path: string | null;
  vehicleId: string | null;
  vehicleName: string;
  /** Every vehicle the link covers; the single fields above mirror the first one. */
  vehicles: { id: string; name: string; plate: string | null }[];
  vehicleIds: string[];
  geofenceIds: string[];
  landmarkIds: string[];
  roadIds: string[];
  plate: string | null;
  expiresAt: string | null;
  expired: boolean;
  active: boolean;
  createdAt: string;
}

/** The absolute link a share opens, built from the address the screen is served on. */
export function shareUrl(path: string, origin?: string): string {
  const base = origin ?? (typeof window === 'undefined' ? '' : window.location.origin);
  return `${base}${path}`;
}

/** The date as the platform writes it: 10-12-2026. */
export function shareDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getDate())}-${two(d.getMonth() + 1)}-${d.getFullYear()}`;
}

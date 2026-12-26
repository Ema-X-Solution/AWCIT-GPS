import { zoneDateText } from '@/lib/time-zone';

/** One share link, as the sharing screen draws it. */
export interface Share {
  id: string;
  name: string;
  description: string | null;
  emails: string | null;
  token: string;
  path: string;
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
  // A share link is opened anywhere; its date is the platform's, not the reader's.
  return zoneDateText(d);
}

import L from 'leaflet';
import { STATUS_COLOR } from '../ui/StatusBadge';
import { VehicleStatus } from '@/lib/types';

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Small round marker with a direction arrow (rotates with the heading).
 * With a label, a dark chip beside it shows the vehicle name and speed.
 */
export function vehicleIcon(status: VehicleStatus, heading: number, selected: boolean, label?: { name: string; speedKmh: number | null; unit: string }): L.DivIcon {
  const color = STATUS_COLOR[status];
  const ring = selected ? '#ffffff' : '#0a1530';
  const speed = label?.speedKmh != null ? ` · ${Math.round(label.speedKmh)} ${escapeHtml(label.unit)}` : '';
  const chip = label
    ? `<span class="vehicle-label${selected ? ' is-selected' : ''}" style="position:absolute;inset-inline-start:26px;top:1px;white-space:nowrap;padding:1px 7px;border-radius:6px;font-size:11px;line-height:18px;background:#0a1530e6;color:#fff;border:1px solid ${selected ? '#f2b632' : '#172b5a'}">${escapeHtml(label.name)}${speed}</span>`
    : '';
  return L.divIcon({
    className: 'vehicle-marker',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    html: `<div style="position:relative;width:22px;height:22px;"><div style="width:22px;height:22px;box-sizing:border-box;border-radius:50%;background:${color};border:2px solid ${ring};box-shadow:0 1px 6px #0009;display:grid;place-items:center;">
      <svg width="12" height="12" viewBox="0 0 24 24" style="transform:rotate(${heading}deg)"><path d="M12 2 20 21 12 17 4 21z" fill="#0a1530"/></svg></div>${chip}</div>`,
  });
}

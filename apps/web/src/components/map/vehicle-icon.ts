import L from 'leaflet';
import { STATUS_COLOR } from '../ui/StatusBadge';
import { VehicleStatus } from '@/lib/types';

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The platform's vehicle marker: a 24px arrow that turns with the heading and takes the state's
 * colour, inside a 25x33 box, with the name and the live speed on a white chip above it and a
 * little tail pointing down at the car. The chip is always on, as the platform keeps it.
 */
export function vehicleIcon(status: VehicleStatus, heading: number, selected: boolean, label?: { name: string; speedKmh: number | null; unit: string }): L.DivIcon {
  const color = STATUS_COLOR[status];
  const speed = label?.speedKmh != null ? ` (${Math.round(label.speedKmh)} ${escapeHtml(label.unit)})` : '';
  const chip = label
    ? `<span class="vehicle-label${selected ? ' is-selected' : ''}" style="position:absolute;bottom:31px;left:50%;transform:translateX(-50%);white-space:nowrap;padding:4px 8px;border-radius:10px;font-size:12px;line-height:18px;font-weight:400;background:#fff;color:#30313D;border:1px solid #DDE3E8;box-shadow:rgba(0,0,0,0.1) -1px 1px 4px;">`
      + `<i style="font-style:normal">${escapeHtml(label.name)}</i>${speed}</span>`
      + `<span style="position:absolute;bottom:27px;left:50%;transform:translateX(-50%);width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:6px solid #fff;filter:drop-shadow(0 1px 0 #DDE3E8)"></span>`
    : '';
  return L.divIcon({
    className: 'vehicle-marker',
    iconSize: [25, 33],
    iconAnchor: [12, 33],
    html: `<div style="position:relative;width:25px;height:33px;">
      <svg width="24" height="24" viewBox="0 0 24 24" style="position:absolute;left:0;bottom:0;transform:rotate(${heading}deg);filter:drop-shadow(0 1px 3px rgba(0,0,0,0.45))">
        <path d="M12 1.5 21.5 22 12 17.6 2.5 22z" fill="${color}" stroke="${selected ? '#ffffff' : 'rgba(10,21,48,0.55)'}" stroke-width="1.4" stroke-linejoin="round"/>
      </svg>${chip}</div>`,
  });
}

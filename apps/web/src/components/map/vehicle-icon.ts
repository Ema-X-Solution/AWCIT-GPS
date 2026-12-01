import L from 'leaflet';
import { STATUS_COLOR } from '../ui/StatusBadge';
import { VehicleStatus } from '@/lib/types';

/** Round marker with a direction arrow; the arrow rotates with the vehicle heading. */
export function vehicleIcon(status: VehicleStatus, heading: number, selected: boolean): L.DivIcon {
  const color = STATUS_COLOR[status];
  const ring = selected ? '#ffffff' : '#0a1530';
  return L.divIcon({
    className: 'vehicle-marker',
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    html: `<div style="width:34px;height:34px;border-radius:50%;background:${color};border:3px solid ${ring};box-shadow:0 2px 8px #0008;display:grid;place-items:center;">
      <svg width="18" height="18" viewBox="0 0 24 24" style="transform:rotate(${heading}deg)"><path d="M12 2 20 21 12 17 4 21z" fill="#0a1530"/></svg></div>`,
  });
}

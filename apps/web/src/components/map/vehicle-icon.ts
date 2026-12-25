import L from 'leaflet';
import { STATUS_COLOR } from '../ui/StatusBadge';
import { VehicleStatus } from '@/lib/types';

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The platform's vehicle marker: a 24px arrow that turns with the heading and takes the state's
 * colour, inside a 25x33 box, with the name and the live speed on a white chip above it and a
 * little tail pointing down at the car. The chip is always on, as the platform keeps it.
 */
export function vehicleIcon(status: VehicleStatus, heading: number, selected: boolean, label?: { name: string; speedKmh: number | null; unit: string }, raised = false): L.DivIcon {
  // A caller that hands over a vehicle without a status gets the offline colour rather than an
  // undefined fill: an SVG painted with fill="undefined" comes out black on every browser.
  const color = STATUS_COLOR[status] ?? STATUS_COLOR.offline;
  const speed = label?.speedKmh != null ? ` (${Math.round(label.speedKmh)} ${escapeHtml(label.unit)})` : '';
  // The name and speed sit in a white pill above the arrow, the way the platform Amr compares us
  // with draws it: 1px hairline, 10px radius, 12px text, a soft shadow, and a 17px gap over the
  // arrow's tip. It is a child of the marker, so it travels with the vehicle as it moves.
  const chip = label
    ? `<span class="vehicle-label${selected ? ' is-selected' : ''}">`
      + `<i>${escapeHtml(label.name)}</i>${speed}</span>`
    : '';
  return L.divIcon({
    className: raised ? 'vehicle-marker has-bubble' : 'vehicle-marker',
    iconSize: [25, 33],
    // The arrow fills the bottom 24px of the 33px box, so its centre sits at y=21: anchoring the
    // marker there puts the arrow's middle on the vehicle's own position. Anchoring the box's foot
    // instead drew the arrow 12px above the car, which is the offset the client saw.
    iconAnchor: [12, 21],
    html: `<div style="position:relative;width:25px;height:33px;">
      <svg width="24" height="24" viewBox="0 0 24 24" style="position:absolute;left:0;bottom:0;transform:rotate(${heading}deg);filter:drop-shadow(0 1px 3px rgba(0,0,0,0.45))">
        <path d="M12 1.5 21.5 22 12 17.6 2.5 22z" fill="${color}" stroke="${selected ? '#ffffff' : 'rgba(10,21,48,0.55)'}" stroke-width="1.4" stroke-linejoin="round"/>
      </svg>${chip}</div>`,
  });
}

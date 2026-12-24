import L from 'leaflet';

/** The pin drawn inline, so a landmark never depends on Leaflet's default icon images. */
export function pinIcon(color = '#0AA5CA', draft = false): L.DivIcon {
  return L.divIcon({
    className: draft ? 'awcit-landmark awcit-landmark-draft' : 'awcit-landmark',
    html:
      `<svg width="26" height="34" viewBox="0 0 26 34" fill="none" xmlns="http://www.w3.org/2000/svg">` +
      `<path d="M13 33C13 33 25 20.6 25 13C25 6.4 19.6 1 13 1C6.4 1 1 6.4 1 13C1 20.6 13 33 13 33Z" fill="${color}" stroke="#ffffff" stroke-width="2"/>` +
      `<circle cx="13" cy="13" r="4.5" fill="#ffffff"/></svg>`,
    iconSize: [26, 34],
    iconAnchor: [13, 33],
  });
}

'use client';
import { api } from '@/lib/api';
import { escapeHtml } from '@/lib/escape-html';
import { Device, Vehicle } from '@/lib/types';

/**
 * The vehicle popup: the floating card the platform opens over the arrow when the arrow is clicked.
 *
 * It is HTML inside a Leaflet popup, the way the platform builds it, so it lives in the map pane:
 * it rides with a drag, keeps its tip on the marker, and closes on a click on the map. The rows
 * come from the vehicle object the list already carries, plus the device record for the expanded
 * model and protocol. Nothing here invents a number: a row with no source shows a dash.
 */
export interface PopupStrings {
  address: string; time: string; stop: string; engine: string; engineHours: string;
  speed: string; status: string; battery: string;
  weight: string; satellites: string; count: string; location: string; altitude: string;
  course: string; driver: string; model: string; plate: string; protocol: string;
  running: string; stopped: string; close: string; expand: string; collapse: string;
  showOnMap: string; countUnit: string; metre: string; details: string; options: string;
  /** The platform writes a duration with no space between a number and its unit. */
  duration: (h: number, m: number, s: number) => string;
}

const DASH = '-';
const pad = (n: number) => String(n).padStart(2, '0');

/** dd-mm-yyyy hh:mm:ss, in the browser's own time zone. */
export function popupStamp(iso: string | null): string {
  if (!iso) return DASH;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return DASH;
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** How long the vehicle has stood still, ticking while the card is open. */
export function popupStop(vehicle: Vehicle, stoppedSince: string | null, now: number, s: PopupStrings): string {
  if (vehicle.status === 'moving' || !stoppedSince) return DASH;
  const from = new Date(stoppedSince).getTime();
  if (Number.isNaN(from)) return DASH;
  const ms = Math.max(0, now - from);
  return s.duration(Math.floor(ms / 3_600_000), Math.floor((ms % 3_600_000) / 60_000), Math.floor((ms % 60_000) / 1000));
}

/** COUNT: the odometer the tracker reports, in kilometres. A tracker that never sent one shows a dash. */
function odometer(vehicle: Vehicle, s: PopupStrings): string {
  const io = vehicle.io ?? {};
  const metres = typeof io.io_16 === 'number' ? io.io_16 : typeof io.io_199 === 'number' ? io.io_199 : null;
  if (metres === null) return DASH;
  return `${Math.round(metres / 1000)} ${s.countUnit}`;
}

/** الموقع: the pair the platform prints, six decimals and a degree sign each. */
function coordinates(vehicle: Vehicle): string {
  if (vehicle.lat === null || vehicle.lon === null) return DASH;
  return `${vehicle.lat.toFixed(6)}°,${vehicle.lon.toFixed(6)}°`;
}

const ARROW = '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">'
  + '<path d="M12 1.5 21.5 22 12 17.6 2.5 22z" fill="currentColor"/></svg>';
const EYE = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">'
  + '<path d="M1.5 12S5 5.5 12 5.5 22.5 12 22.5 12 19 18.5 12 18.5 1.5 12 1.5 12z"/>'
  + '<circle cx="12" cy="12" r="3.2"/></svg>';
const CROSS = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">'
  + '<path d="M4 4 20 20M20 4 4 20"/></svg>';

export interface PopupState {
  device: Device | null;
  /**
   * The public share card: the same rows, without the controls that only make sense to a signed-in
   * operator. Nothing here writes anything - the kebab opens the vehicle's other tabs, the tabs switch
   * the row set, the eye flies the map and the close dismisses - so on a share link the card is the
   * rows alone, all of them shown at once.
   */
  readOnly?: boolean;
  /** The status word, already translated: the card is a string builder and has no i18n of its own. */
  statusText?: string;
  /** The vehicle's own record, which carries the three facts the list does not. */
  facts: VehicleFacts | null;
  now: number;
  expanded: boolean;
}

/** What one call to the vehicle's own record answers: the newest position's two facts, and the stop. */
export interface VehicleFacts { satellites: number | null; altitude: number | null; stoppedSince: string | null }

/** The card, top to bottom: a 44px head, the rows, and the strip that opens the rest of them. */
export function vehiclePopupHtml(vehicle: Vehicle, s: PopupStrings, state: PopupState): string {
  const row = (label: string, value: string, cls = '') =>
    `<div class="map-popup__row${cls}"><dt>${escapeHtml(label)}</dt><dd>${value}</dd></div>`;

  const maps = vehicle.lat !== null && vehicle.lon !== null
    ? `https://www.google.com/maps?q=${vehicle.lat},${vehicle.lon}`
    : null;
  const hasAddress = !!(vehicle.address && vehicle.address.trim());
  // No address, no controls: a dash with a maps link and an eye beside it would be two buttons that
  // lead nowhere. The row keeps its place and says "-", and the controls arrive with the address.
  const address = !hasAddress
    ? DASH
    : `<a class="map-popup__address" href="${maps}" target="_blank" rel="noopener noreferrer">${escapeHtml(vehicle.address!.trim())}</a>`
      + (state.readOnly
        ? ''
        : `<button type="button" class="map-popup__eye" data-popup-locate title="${escapeHtml(s.showOnMap)}" aria-label="${escapeHtml(s.showOnMap)}">${EYE}</button>`);

  const engine = vehicle.ignition === null ? DASH : vehicle.ignition ? escapeHtml(s.running) : escapeHtml(s.stopped);
  const speed = vehicle.speedKmh === null || vehicle.speedKmh === undefined
    ? DASH : `${Math.round(vehicle.speedKmh)} ${escapeHtml(s.countUnit === 'km' ? 'km/h' : 'كم/س')}`;
  const status = state.statusText ? escapeHtml(state.statusText) : DASH;
  const battery = vehicle.batteryPct === null || vehicle.batteryPct === undefined ? DASH : `${Math.round(vehicle.batteryPct)}%`;
  const satellitesOf = state.facts ? state.facts.satellites : vehicle.satellites ?? null;
  const satellites = satellitesOf === null || satellitesOf === undefined ? DASH : String(satellitesOf);
  const course = vehicle.heading === null || vehicle.heading === undefined ? DASH : `${Math.round(vehicle.heading)}°`;
  const altitudeOf = state.facts ? state.facts.altitude : vehicle.altitude ?? null;
  const plate = vehicle.plate && vehicle.plate.trim() ? escapeHtml(vehicle.plate) : DASH;
  // A share link is handed the device with the vehicle, because the card's reader has no session to
  // ask /devices with; the dashboard keeps reading it from the device endpoint as before.
  const modelOf = state.device?.model ?? vehicle.device?.model ?? null;
  const protocolOf = state.device?.protocol ?? vehicle.device?.protocol ?? null;
  const model = modelOf ? escapeHtml(modelOf) : DASH;
  const protocol = protocolOf ? escapeHtml(protocolOf) : DASH;

  const base = [
    row(s.address, address, ' map-popup__row--address'),
    row(s.time, escapeHtml(popupStamp(vehicle.lastPositionAt))),
    row(s.stop, escapeHtml(popupStop(vehicle, state.facts?.stoppedSince ?? null, state.now, s))),
    row(s.engine, engine),
    row(s.speed, speed),
    row(s.status, status),
    row(s.battery, battery),
    row(s.engineHours, DASH),
    row(s.weight, DASH),
    row(s.satellites, satellites),
    row(s.count, escapeHtml(odometer(vehicle, s))),
  ].join('');

  const expanded = state.readOnly ? true : state.expanded;
  const more = expanded ? [
    row(s.location, escapeHtml(coordinates(vehicle))),
    row(s.altitude, altitudeOf === null || altitudeOf === undefined ? DASH : `${Math.round(altitudeOf)} ${s.metre}`),
    row(s.course, escapeHtml(course)),
    row(s.driver, vehicle.driver?.name ? escapeHtml(vehicle.driver.name) : DASH),
    row(s.model, model),
    row(s.plate, plate),
    row(s.protocol, protocol),
  ].join('') : '';

  const tab = (key: 'main' | 'more', active: boolean, glyph: string, label: string) =>
    `<button type="button" class="map-popup__tab${active ? ' is-active' : ''}" data-popup-tab="${key}" aria-label="${escapeHtml(label)}">`
    + `<span class="map-popup__${glyph}"></span></button>`;

  const head = state.readOnly
    ? '<div class="map-popup__head">'
      + `<div class="map-popup__name" title="${escapeHtml(vehicle.name)}">${escapeHtml(vehicle.name)}</div>`
      + '</div>'
    : '<div class="map-popup__head">'
      + `<button type="button" class="map-popup__locate" data-popup-locate title="${escapeHtml(s.showOnMap)}" aria-label="${escapeHtml(s.showOnMap)}">${ARROW}</button>`
      + `<div class="map-popup__name" title="${escapeHtml(vehicle.name)}">${escapeHtml(vehicle.name)}</div>`
      + '<div class="map-popup__tabs">'
      + tab('main', !expanded, 'menu', s.details)
      + tab('more', expanded, 'dots', expanded ? s.collapse : s.expand)
      + '</div>'
      + `<button type="button" class="map-popup__kebab" data-popup-menu aria-label="${escapeHtml(s.options)}" title="${escapeHtml(s.options)}"></button>`
      + `<button type="button" class="map-popup__close" data-popup-close aria-label="${escapeHtml(s.close)}">${CROSS}</button>`
      + '</div>';

  return `<div class="map-popup${state.readOnly ? ' map-popup--readonly' : ''}" data-vehicle-id="${escapeHtml(vehicle.id)}">`
    + head
    + '<div class="map-popup__body">'
    + `<div class="map-popup__rows">${base}${more}</div>`
    + (state.readOnly
      ? ''
      : `<button type="button" class="map-popup__more" data-popup-more aria-label="${escapeHtml(expanded ? s.collapse : s.expand)}"><span class="map-popup__dots"></span></button>`)
    + '</div></div>';
}

/**
 * The facts the list does not carry: when the vehicle came to a standstill, how many satellites its
 * newest position had, and how high it was. One request per vehicle, kept for the page's lifetime.
 * A refusal leaves a null rather than a wrong value, and the row then shows a dash.
 */
const factsCache = new Map<string, Promise<VehicleFacts | null>>();
export function loadFacts(vehicleId: string): Promise<VehicleFacts | null> {
  const hit = factsCache.get(vehicleId);
  if (hit) return hit;
  const p = api<Vehicle>(`/vehicles/${vehicleId}`)
    .then((full) => ({
      satellites: full.satellites ?? null,
      altitude: full.altitude ?? null,
      stoppedSince: full.stoppedSince ?? null,
    }))
    .catch(() => null);
  factsCache.set(vehicleId, p);
  return p;
}

/** The device behind the expanded model and protocol; a non-admin account simply gets none. */
const deviceCache = new Map<string, Promise<Device | null>>();
export function loadDevice(vehicleId: string): Promise<Device | null> {
  const hit = deviceCache.get(vehicleId);
  if (hit) return hit;
  const p = api<Device[] | { rows: Device[] }>(`/devices?vehicleId=${vehicleId}`)
    .then((answer) => (Array.isArray(answer) ? answer[0] : answer.rows?.[0]) ?? null)
    .catch(() => null);
  deviceCache.set(vehicleId, p);
  return p;
}

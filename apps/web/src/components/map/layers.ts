import L from 'leaflet';
// Registers L.maplibreGL, used only by the optional Arabic satellite layer below.
import '@maplibre/maplibre-gl-leaflet';
import { setWorkerUrl } from 'maplibre-gl';

import type { MapLayer } from './layer-options';
export * from './layer-options';

interface LayerSpec {
  /** Raster base tiles. Omitted when the layer is a vector style. */
  url?: string;
  /** MapLibre style URL; when set, the whole base renders through maplibre-gl inside Leaflet. */
  vectorStyle?: string;
  /** Must be shown as-is: each provider requires its own credit line. */
  attribution: string;
  /** How far the map may zoom: past `maxNativeZoom` Leaflet upscales the last real tile. */
  maxZoom: number;
  /**
   * The highest zoom this provider actually serves. Past it Leaflet scales the last real tile
   * instead of asking for one that does not exist, which is what Esri answers with its grey
   * "Map data not yet available" tile. Each provider has its own number; they are not shared.
   */
  maxNativeZoom: number;
  /** Transparent label tiles drawn over the imagery (place and road names). */
  reference?: { url: string; maxZoom: number; maxNativeZoom: number }[];
}

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';

/**
 * Esri key for the Arabic layer, read at runtime from the api for the signed-in session only
 * (GET /api/map/config), never from the repo and never to an anonymous visitor.
 */
let esriKey: Promise<string> | undefined;
const loadEsriKey = () =>
  (esriKey ??= fetch('/api/map/config')
    .then((r) => (r.ok ? r.json() : { esriKey: '' }))
    .then((j) => String((j as { esriKey?: string }).esriKey ?? ''))
    .catch(() => ''));

/** Esri Basemap Styles v2: the only Esri service whose labels honour language=ar. */
const ESRI_STYLES = 'https://basemapstyles-api.arcgis.com/arcgis/rest/services/styles/v2/styles';

/** Imagery plus a transparent vector label layer in one language, drawn by maplibre-gl inside Leaflet. */
const labelledSatellite = (language: 'ar' | 'en'): LayerSpec => ({
  url: `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`,
  vectorStyle: `${ESRI_STYLES}/arcgis/imagery/labels?language=${language}`,
  attribution:
    'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noreferrer">Esri</a> — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
  maxZoom: 22,
  // Measured: World Imagery serves real tiles through z19 (Riyadh z19 is a 25 KB JPEG) and answers
  // z20 and above with the same 2521-byte "Map data not yet available" tile.
  maxNativeZoom: 19,
});

/** Tile sources. Esri World Imagery and OpenStreetMap only; no Google tiles anywhere. */
export const MAP_LAYERS: Record<MapLayer, LayerSpec> = {
  satellite: {
    url: `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`,
    // Hybrid: place names and roads over the imagery, all from Esri.
    // Road names only up to zoom 10 (highway numbers), so close-up views stay clean.
    reference: [
      // Measured over London: place labels are real through z17 and blank from z18, so the labels
      // stay drawn (upscaled) instead of disappearing above the level the service carries.
      { url: `${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`, maxZoom: 22, maxNativeZoom: 17 },
      // Measured over Riyadh: real road tiles through z18, blank from z19. The display cap of 10 is
      // deliberate (highway numbers only), so the native max never comes into play today.
      { url: `${ESRI}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`, maxZoom: 10, maxNativeZoom: 18 },
    ],
    attribution:
      'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noreferrer">Esri</a> — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    maxZoom: 22,
    maxNativeZoom: 19,
  },
  street: {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    maxZoom: 22,
    // Measured: osm.org serves z19 (a 6.7 KB PNG) and answers z20 with HTTP 400. 19 is also the
    // documented maximum of the standard raster tiles.
    maxNativeZoom: 19,
  },
  // Additions only: the same imagery with place names in one language (see labelledSatellite).
  satelliteAr: labelledSatellite('ar'),
  satelliteEn: labelledSatellite('en'),
};

/**
 * Some of the imagery the providers serve has no data for a place at a zoom, and Esri answers with a
 * flat grey card reading "Map data not yet available". That is a real 200 image, so Leaflet draws it
 * and the map looks broken. This layer recognises that card as it loads, and the map stops at the
 * last zoom that has real imagery for the area in view instead of showing it: the user never sees the
 * grey tile, and cannot zoom past the imagery that exists. Panning somewhere with imagery lets the
 * zoom go deeper again.
 */
/** z/x/y -> true when that tile is the grey card. Shared by every map on the page. */
const noDataTiles = new Map<string, boolean>();
/** The grey card is flat: an 8x8 average of it is nearly one colour. Real imagery never is. */
const FLAT_DEVIATION = 9;
const GREY_LEVEL = { min: 150, max: 235 };

/** True when the drawn tile is the provider's flat "no data" card. */
function isNoDataTile(img: HTMLImageElement): boolean {
  if (!img.naturalWidth || !img.naturalHeight) return false;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 8;
    canvas.height = 8;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0, 8, 8);
    const { data } = ctx.getImageData(0, 0, 8, 8);
    let sum = 0;
    let sumSq = 0;
    let opaque = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 250) continue;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      sum += lum;
      sumSq += lum * lum;
      opaque += 1;
    }
    // A transparent tile is a label overlay with nothing to say here, not a missing one.
    if (opaque < 48) return false;
    const mean = sum / opaque;
    const deviation = Math.sqrt(Math.max(0, sumSq / opaque - mean * mean));
    return deviation < FLAT_DEVIATION && mean >= GREY_LEVEL.min && mean <= GREY_LEVEL.max;
  } catch {
    // A tainted canvas must never break the map; treat it as real imagery.
    return false;
  }
}

/** What the tiles of one zoom level in the current view turned out to be. */
interface NoDataTally { zoom: number; grey: number; real: number }

type TallyLayer = L.TileLayer & { _tally?: NoDataTally; _onVerdict?: () => void };

/** A base tile layer that counts, per zoom, how many of the drawn tiles are the grey card. */
const NoDataTileLayer = L.TileLayer.extend({
  createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
    // createTile is protected in the typings; the base implementation is what we want to keep.
    const base = L.TileLayer.prototype as unknown as {
      createTile: (this: L.TileLayer, c: L.Coords, d: L.DoneCallback) => HTMLElement;
    };
    const tile = base.createTile.call(this as unknown as L.TileLayer, coords, done) as HTMLImageElement;
    L.DomEvent.on(tile, 'load', () => {
      const layer = this as unknown as TallyLayer;
      const key = `${coords.z}/${coords.x}/${coords.y}`;
      const known = noDataTiles.get(key);
      const grey = known ?? isNoDataTile(tile);
      if (known === undefined) noDataTiles.set(key, grey);
      const tally = layer._tally;
      if (!tally || tally.zoom !== coords.z) layer._tally = { zoom: coords.z, grey: grey ? 1 : 0, real: grey ? 0 : 1 };
      else if (grey) tally.grey += 1;
      else tally.real += 1;
      layer._onVerdict?.();
    });
    return tile;
  },
});

/**
 * Holds the map at the last zoom with real imagery for the area in view.
 *
 * It waits until a zoom level's tiles have had time to report, and steps back one level when most of
 * them are the grey card. The step is instant and silent: no message, no spinner. The tally is reset
 * whenever the view moves, so panning to an area that does have imagery lets the zoom go deeper.
 */
function guardNoDataZoom(map: L.Map, layer: L.TileLayer): void {
  const tallyLayer = layer as TallyLayer;
  let stepping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const evaluate = () => {
    const tally = tallyLayer._tally;
    if (stepping || !tally) return;
    const total = tally.grey + tally.real;
    // One stray grey tile is not an area without imagery: most of what is on screen has to be grey.
    if (total < 4 || tally.grey / total <= 0.5) return;
    if (tally.zoom <= map.getMinZoom()) return;
    stepping = true;
    // The tally carries the zoom the tiles were requested at, which below `maxNativeZoom` is the
    // map's own zoom but above it is the native level: stepping to tile zoom minus one lands on the
    // last level that can actually have different imagery.
    tallyLayer._tally = undefined;
    map.setZoom(tally.zoom - 1, { animate: false });
    setTimeout(() => { stepping = false; }, 400);
  };
  const schedule = () => { clearTimeout(timer); timer = setTimeout(evaluate, 180); };
  tallyLayer._onVerdict = schedule;
  map.on('moveend zoomend', schedule);
  map.on('movestart', () => { tallyLayer._tally = undefined; });
}

/** Adds one layer (imagery plus its label overlays) to a map. The caller removes the previous group. */
export function addMapLayer(map: L.Map, layer: MapLayer): L.FeatureGroup {
  const spec = MAP_LAYERS[layer];
  if (spec.vectorStyle) {
    // Next does not bundle maplibre's worker; it ships in /public and is served as-is.
    setWorkerUrl('/maplibre-gl-worker.mjs');
    // Raster imagery first (covers every zoom level), Arabic labels on top in the labels pane.
    if (!map.getPane('labels')) map.createPane('labels').style.zIndex = '250';
    const imagery = new (NoDataTileLayer as unknown as new (u: string, o: L.TileLayerOptions) => L.TileLayer)(spec.url ?? '', {
      maxZoom: spec.maxZoom, maxNativeZoom: spec.maxNativeZoom, attribution: spec.attribution, crossOrigin: 'anonymous',
    });
    guardNoDataZoom(map, imagery);
    const group = L.featureGroup([imagery]).addTo(map);
    const style = spec.vectorStyle;
    loadEsriKey().then((key) => {
      // No key on the server: imagery only, no failing label requests.
      if (!key || !map.hasLayer(group)) return;
      // pane is a Leaflet option the runtime accepts but the typings omit.
      const gl = L.maplibreGL({ style: `${style}&token=${key}`, pane: 'labels' } as L.LeafletMaplibreGLOptions & { pane: string });
      group.addLayer(gl);
    });
    return group;
  }
  const base = new (NoDataTileLayer as unknown as new (u: string, o: L.TileLayerOptions) => L.TileLayer)(spec.url ?? '', {
    maxZoom: spec.maxZoom, maxNativeZoom: spec.maxNativeZoom, attribution: spec.attribution, crossOrigin: 'anonymous',
  });
  guardNoDataZoom(map, base);
  // Own pane: above the imagery, below trails, geofences and markers.
  if (!map.getPane('labels')) map.createPane('labels').style.zIndex = '250';
  const labels = (spec.reference ?? []).map((r) =>
    L.tileLayer(r.url, { maxZoom: r.maxZoom, maxNativeZoom: r.maxNativeZoom, pane: 'labels' }));
  return L.featureGroup([base, ...labels]).addTo(map);
}

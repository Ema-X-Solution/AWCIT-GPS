import L from 'leaflet';
// Registers L.maplibreGL, used only by the optional Arabic satellite layer below.
import '@maplibre/maplibre-gl-leaflet';
import { setWorkerUrl } from 'maplibre-gl';

export type MapLayer = 'satellite' | 'street' | 'satelliteAr' | 'satelliteEn';

/** Picker order: hybrid satellite, street, then satellite with Arabic names. */
export const MAP_LAYER_ORDER: MapLayer[] = ['satellite', 'street', 'satelliteAr', 'satelliteEn'];

/** Before any position arrives the map shows Saudi Arabia, never another place. */
/** Whole country, fitted to the screen: south-west and north-east corners. */
export const SAUDI_BOUNDS: L.LatLngBoundsLiteral = [[16.3, 34.6], [32.2, 55.7]];

/** Satellite first: the dashboard opens on imagery, like the platform AWCIT compares us with. */
export const DEFAULT_MAP_LAYER: MapLayer = 'satelliteAr';

interface LayerSpec {
  /** Raster base tiles. Omitted when the layer is a vector style. */
  url?: string;
  /** MapLibre style URL; when set, the whole base renders through maplibre-gl inside Leaflet. */
  vectorStyle?: string;
  /** Must be shown as-is: each provider requires its own credit line. */
  attribution: string;
  maxZoom: number;
  /** Transparent label tiles drawn over the imagery (place and road names). */
  reference?: { url: string; maxZoom: number }[];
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
  maxZoom: 19,
});

/** Tile sources. Esri World Imagery and OpenStreetMap only; no Google tiles anywhere. */
export const MAP_LAYERS: Record<MapLayer, LayerSpec> = {
  satellite: {
    url: `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`,
    // Hybrid: place names and roads over the imagery, all from Esri.
    // Road names only up to zoom 10 (highway numbers), so close-up views stay clean.
    reference: [
      { url: `${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`, maxZoom: 19 },
      { url: `${ESRI}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`, maxZoom: 10 },
    ],
    attribution:
      'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noreferrer">Esri</a> — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    maxZoom: 19,
  },
  street: {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    maxZoom: 19,
  },
  // Additions only: the same imagery with place names in one language (see labelledSatellite).
  satelliteAr: labelledSatellite('ar'),
  satelliteEn: labelledSatellite('en'),
};

/** Adds one layer (imagery plus its label overlays) to a map. The caller removes the previous group. */
export function addMapLayer(map: L.Map, layer: MapLayer): L.FeatureGroup {
  const spec = MAP_LAYERS[layer];
  if (spec.vectorStyle) {
    // Next does not bundle maplibre's worker; it ships in /public and is served as-is.
    setWorkerUrl('/maplibre-gl-worker.mjs');
    // Raster imagery first (covers every zoom level), Arabic labels on top in the labels pane.
    if (!map.getPane('labels')) map.createPane('labels').style.zIndex = '250';
    const imagery = L.tileLayer(spec.url ?? '', { maxZoom: spec.maxZoom, attribution: spec.attribution });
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
  const base = L.tileLayer(spec.url ?? '', { maxZoom: spec.maxZoom, attribution: spec.attribution });
  // Own pane: above the imagery, below trails, geofences and markers.
  if (!map.getPane('labels')) map.createPane('labels').style.zIndex = '250';
  const labels = (spec.reference ?? []).map((r) => L.tileLayer(r.url, { maxZoom: r.maxZoom, pane: 'labels' }));
  return L.featureGroup([base, ...labels]).addTo(map);
}

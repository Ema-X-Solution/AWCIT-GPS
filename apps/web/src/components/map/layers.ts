import L from 'leaflet';
// Registers L.maplibreGL, used only by the optional Arabic satellite layer below.
import '@maplibre/maplibre-gl-leaflet';
import { setWorkerUrl } from 'maplibre-gl';

export type MapLayer = 'satellite' | 'street' | 'satelliteAr';

/** Picker order: hybrid satellite, street, then satellite with Arabic names. */
export const MAP_LAYER_ORDER: MapLayer[] = ['satellite', 'street', 'satelliteAr'];

/** Before any position arrives the map shows Saudi Arabia, never another place. */
/** Whole country, fitted to the screen: south-west and north-east corners. */
export const SAUDI_BOUNDS: L.LatLngBoundsLiteral = [[16.3, 34.6], [32.2, 55.7]];

/** Satellite first: the dashboard opens on imagery, like the platform AWCIT compares us with. */
export const DEFAULT_MAP_LAYER: MapLayer = 'satellite';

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

/** Esri Location Platform key for the Arabic layer. Inlined at build time, never committed. */
const ESRI_KEY = process.env.NEXT_PUBLIC_ESRI_API_KEY ?? '';

/** Esri Basemap Styles v2: the only Esri service whose labels honour language=ar. */
const ESRI_STYLES = 'https://basemapstyles-api.arcgis.com/arcgis/rest/services/styles/v2/styles';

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
  // Addition only: the same imagery with place names in Arabic, drawn by maplibre-gl inside
  // Leaflet, so every existing layer and feature stays exactly as it was.
  satelliteAr: {
    vectorStyle: `${ESRI_STYLES}/arcgis/imagery?language=ar&token=${ESRI_KEY}`,
    attribution:
      'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noreferrer">Esri</a> — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    maxZoom: 19,
  },
};

/** Adds one layer (imagery plus its label overlays) to a map. The caller removes the previous group. */
export function addMapLayer(map: L.Map, layer: MapLayer): L.FeatureGroup {
  const spec = MAP_LAYERS[layer];
  if (spec.vectorStyle) {
    // Next does not bundle maplibre's worker; it ships in /public and is served as-is.
    setWorkerUrl('/maplibre-gl-worker.mjs');
    // tilePane keeps the vector canvas under trails, geofences and markers.
    // pane is a Leaflet option the runtime accepts but the typings omit.
    const gl = L.maplibreGL({ style: spec.vectorStyle, pane: 'tilePane' } as L.LeafletMaplibreGLOptions & { pane: string });
    // The caller reorders the group; a maplibre layer has no z-reorder of its own.
    const pinned = gl as L.Layer & { bringToBack?: () => void; bringToFront?: () => void };
    pinned.bringToBack = () => undefined;
    pinned.bringToFront = () => undefined;
    return L.featureGroup([gl]).addTo(map);
  }
  const base = L.tileLayer(spec.url ?? '', { maxZoom: spec.maxZoom, attribution: spec.attribution });
  // Own pane: above the imagery, below trails, geofences and markers.
  if (!map.getPane('labels')) map.createPane('labels').style.zIndex = '250';
  const labels = (spec.reference ?? []).map((r) => L.tileLayer(r.url, { maxZoom: r.maxZoom, pane: 'labels' }));
  return L.featureGroup([base, ...labels]).addTo(map);
}

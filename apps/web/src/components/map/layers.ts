import L from 'leaflet';

export type MapLayer = 'satellite' | 'street';

/** Before any position arrives the map shows Saudi Arabia, never another place. */
/** Whole country, fitted to the screen: south-west and north-east corners. */
export const SAUDI_BOUNDS: L.LatLngBoundsLiteral = [[16.3, 34.6], [32.2, 55.7]];

/** Satellite first: the dashboard opens on imagery, like the platform AWCIT compares us with. */
export const DEFAULT_MAP_LAYER: MapLayer = 'satellite';

interface LayerSpec {
  url: string;
  /** Must be shown as-is: each provider requires its own credit line. */
  attribution: string;
  maxZoom: number;
  /** Transparent label tiles drawn over the imagery (place and road names). */
  reference?: { url: string; maxZoom: number }[];
}

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';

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
};

/** Adds one layer (imagery plus its label overlays) to a map. The caller removes the previous group. */
export function addMapLayer(map: L.Map, layer: MapLayer): L.FeatureGroup {
  const spec = MAP_LAYERS[layer];
  const base = L.tileLayer(spec.url, { maxZoom: spec.maxZoom, attribution: spec.attribution });
  // Own pane: above the imagery, below trails, geofences and markers.
  if (!map.getPane('labels')) map.createPane('labels').style.zIndex = '250';
  const labels = (spec.reference ?? []).map((r) => L.tileLayer(r.url, { maxZoom: r.maxZoom, pane: 'labels' }));
  return L.featureGroup([base, ...labels]).addTo(map);
}

/** The other layer, for a single-button toggle. */
export const nextMapLayer = (layer: MapLayer): MapLayer => (layer === 'satellite' ? 'street' : 'satellite');

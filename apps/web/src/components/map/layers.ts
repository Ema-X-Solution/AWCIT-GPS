import L from 'leaflet';

export type MapLayer = 'satellite' | 'street';

/** Satellite first: the dashboard opens on imagery, like the platform AWCIT compares us with. */
export const DEFAULT_MAP_LAYER: MapLayer = 'satellite';

interface LayerSpec {
  url: string;
  /** Must be shown as-is: each provider requires its own credit line. */
  attribution: string;
  maxZoom: number;
}

/** Tile sources. Esri World Imagery and OpenStreetMap only; no Google tiles anywhere. */
export const MAP_LAYERS: Record<MapLayer, LayerSpec> = {
  satellite: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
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

/** Adds the tiles of one layer to a map. The caller removes the previous tile layer. */
export function addMapLayer(map: L.Map, layer: MapLayer): L.TileLayer {
  const spec = MAP_LAYERS[layer];
  return L.tileLayer(spec.url, { maxZoom: spec.maxZoom, attribution: spec.attribution }).addTo(map);
}

/** The other layer, for a single-button toggle. */
export const nextMapLayer = (layer: MapLayer): MapLayer => (layer === 'satellite' ? 'street' : 'satellite');

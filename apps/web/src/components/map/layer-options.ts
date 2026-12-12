import type L from 'leaflet';

export type MapLayer = 'satellite' | 'street' | 'satelliteAr' | 'satelliteEn';

/** Picker order: hybrid satellite, street, then satellite with Arabic names. */
export const MAP_LAYER_ORDER: MapLayer[] = ['satellite', 'street', 'satelliteAr', 'satelliteEn'];

/** Before any position arrives the map shows Saudi Arabia, never another place. */
/** Whole country, fitted to the screen: south-west and north-east corners. */
export const SAUDI_BOUNDS: L.LatLngBoundsLiteral = [[16.3, 34.6], [32.2, 55.7]];

/** Satellite first: the dashboard opens on imagery, like the platform AWCIT compares us with. */
export const DEFAULT_MAP_LAYER: MapLayer = 'satelliteAr';

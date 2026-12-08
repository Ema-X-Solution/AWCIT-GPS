/** The map tools the rail switches on and off. */
export interface MapTools {
  cluster: boolean;
  objects: boolean;
  geofences: boolean;
  routes: boolean;
  poi: boolean;
  names: boolean;
  trail: boolean;
  traffic: boolean;
}

/** The platform's own defaults: cluster, vehicles, routes, POI and names are on; fences, trail and traffic are off. */
export const DEFAULT_MAP_TOOLS: MapTools = {
  cluster: true,
  objects: true,
  geofences: false,
  routes: true,
  poi: true,
  names: true,
  trail: false,
  traffic: false,
};

/** The one badge a row shows, in the api's precedence: disabled, expired, offline, moving, idle, stopped. */
export type VehicleStatus = 'moving' | 'idle' | 'stopped' | 'offline' | 'disabled' | 'expired';

/** The ten options of the filter popup, in the api's own codes (its `state` parameter). */
export type VehicleStateKey =
  | 'move' | 'stop' | 'engine_on' | 'engine_off' | 'online'
  | 'offline' | 'park' | 'idle' | 'expired' | 'inactive';

/** Where the tracker gets its power, decided by the api from the last record's IO. */
export type PowerSource = 'vehicle' | 'battery' | 'unknown';

export interface PowerState {
  source: PowerSource;
  externalVoltageV: number | null;
  batteryVoltageV: number | null;
  batteryLevelPct: number | null;
}

/** The driver a vehicle's cards name: the first car assignment the drivers screen made. */
export interface VehicleDriver {
  id: string; name: string; rfid: string | null; phone: string | null; email: string | null;
}

export interface Vehicle {
  id: string; name: string; plate: string | null; type: string | null; speedLimitKmh: number;
  lat: number | null; lon: number | null; speedKmh: number | null; heading: number | null;
  ignition: boolean | null; lastPositionAt: string | null; status: VehicleStatus;
  batteryPct: number | null; address: string | null;
  // The facts the ten-state filter reads, all computed on the api so the screen never re-derives them.
  online?: boolean; engineStatus?: 'on' | 'off' | null; isExpired?: boolean; active?: boolean;
  groupId?: string | null; imei?: string | null; deviceEnabled?: boolean | null; lastSeenAt?: string | null;
  power?: PowerState;
  /** Satellites of the newest stored position; null when the protocol never reported a count. */
  satellites?: number | null;
  /** Metres above sea level on that same position; null when the protocol never reported one. */
  altitude?: number | null;
  /** When the vehicle last came to a standstill, from its own stored positions (carries across days). */
  stoppedSince?: string | null;
  /** The io values the card's sensor rows read (io_16, io_199, io_21, io_67, io_113, io_239). */
  io?: Record<string, number | boolean | string> | null;
  /** The device's model and protocol, when the api sent them with the vehicle (a share link has no session to ask /devices with). */
  device?: { model: string | null; protocol: string | null } | null;
  /** The driver this car is assigned to on the drivers screen; null until one is assigned. */
  driver?: VehicleDriver | null;
  // Dialog tabs (present once the vehicle is saved with them).
  groupName?: string | null; phone?: string | null;
  installDate?: string | null; simActivatedAt?: string | null; simExpiresAt?: string | null;
  registrationNo?: string | null; vin?: string | null; ownerName?: string | null;
  notes?: string | null; comment?: string | null;
  iconType?: string; iconColorMoving?: string; iconColorStopped?: string; iconColorOffline?: string;
  iconColorEngine?: string; iconColorBlocked?: string;
  gpsCheck?: boolean; detectMoveBy?: string; detectSpeedBy?: string;
  minMoveSpeedKmh?: number; fuelIncreaseThreshold?: number; fuelTheftThreshold?: number;
  trailColor?: string; trailLength?: number; trailDistanceKm?: number;
}

export type AlertType = 'overspeed' | 'geofence_enter' | 'geofence_exit';

export interface Alert {
  id: string; type: AlertType; vehicleId: string; occurredAt: string; createdAt: string; readAt: string | null;
  lat: number | null; lon: number | null; data: Record<string, unknown> | null;
  vehicle: { id: string; name: string; plate: string | null };
}

export interface Device {
  id: string; imei: string; model: string | null; protocol: string; vehicleId: string | null;
  /** The catalog row this device is known to be; its manufacturer is the catalog's own. */
  modelId?: string | null;
  lastSeenAt: string | null; enabled: boolean; vehicle: { id: string; name: string } | null;
  /** The Traccar device id once the linker has one; null while the link is pending or failed. */
  traccarDeviceId?: number | null;
  /** How the device reaches us: through Traccar, or straight to our own listener. */
  route?: 'direct' | 'gateway' | null;
  /** When the linker last tried, so a failed attempt is distinguishable from one never made. */
  linkAttemptedAt?: string | null;
  /** True when a password is set. The password itself is never returned. */
  hasApnPassword?: boolean;
  /** True when the device has ever sent a valid fix, whatever its clock said. */
  hasValidFix?: boolean;
  /** The last time a record was refused because the device's own clock was ahead of ours. */
  futureRejectedAt?: string | null;
}

/** A driver on the drivers screen, with the cars it is assigned to. */
export interface Driver {
  id: string; name: string; rfid: string | null; phone: string | null; email: string | null;
  description: string | null;
  /** «هوية شخصية»: the platform's column with no form field; null until an import fills it. */
  nationalId: string | null;
  /** «الجهاز الحالي»: always null today, because the platform's control for it is disabled. */
  currentVehicleId: string | null; currentVehicleName: string | null;
  /** «الاجهزة»: the cars the driver is assigned to. */
  vehicles: { id: string; name: string }[];
  createdAt: string; updatedAt: string;
}

/** One entry of the server's protocol registry, as the activation screen needs it. */
export interface ProtocolOption {
  id: string; name: string; manufacturer: string; identifierType: string; defaultRoute: 'direct' | 'gateway';
  /** catalogued | enabled | tested | verified. Being listed is not a promise: only a device proves it. */
  lifecycle: string;
  /** The port a device of this protocol points at, from the registry. */
  listenerPort: number;
  listenerPublic: boolean;
  /** The device endpoint host the deployment named, or null when the dashboard's own host is it. */
  deviceHost: string | null;
  transports: string[];
}

/**
 * What an activation waits for, each with the clock it belongs to: the device's own fix time, the time
 * the record reached us, and when the operator registered it.
 */
export interface FirstContact {
  deviceId: string;
  registeredAt: string;
  lastSeenAt: string | null;
  /** Any record at all, live or replayed. */
  firstReceivedAt: string | null;
  /** The first record a live connection delivered: proof the device was connected. */
  firstLiveReceivedAt: string | null;
  /** The first record replay wrote: recovered history, not a connection. */
  firstReplayedReceivedAt: string | null;
  /** True when a live connection delivered a valid fix: the activation is complete. */
  hasValidFix: boolean;
  /** A valid fix exists, but only replay wrote it: the device itself has not reported yet. */
  hasHistoricalFixOnly: boolean;
  /**
   * A valid fix exists, but its origin was never recorded - it predates the column that says where a
   * position came from. Not the same claim as replay: nobody knows, so the screen says so.
   */
  hasUnprovenFixOnly: boolean;
  /** When the most recent record reached us: what "connected now" means. */
  lastReceivedAt: string | null;
  /** The first valid fix in the device's own time, and when its live connection delivered it. */
  firstFixAt: string | null;
  firstFixReceivedAt: string | null;
  firstFix: { lat: number; lon: number } | null;
  /** Seconds since registration, so the waiting states survive closing the screen. */
  secondsSinceRegistration: number;
}

/** One model in the published device catalog, with whether a device of it can be registered today. */
export interface CatalogItem {
  id: string; displayName: string; manufacturer: string | null; model: string;
  protocolId: string | null; protocolName: string | null;
  available: boolean; unavailableReason: 'no-protocol' | 'unknown-protocol' | 'not-enabled' | null;
  testLevel: string | null;
  /** Every other protocol this same published name appears under: the operator has to choose one. */
  alsoPublishedUnder: { protocolId: string; modelId: string; available: boolean }[];
}

export interface CatalogPage {
  total: number; items: CatalogItem[];
  facets: {
    manufacturers: { name: string; count: number }[];
    protocols: { id: string; name: string; count: number; available: boolean }[];
    available: number; unresolvedManufacturer: number; withoutProtocol: number;
  };
}

export interface Trip {
  id: string; vehicleId: string; startedAt: string; endedAt: string | null; lastMovingAt: string | null;
  startLat: number; startLon: number; endLat: number | null; endLon: number | null; distanceM: number; maxSpeedKmh: number;
}

export interface TrackPoint { ts: string; lat: number; lon: number; speedKmh: number; heading: number }

/** A zone: either a polygon of corners or a circle of a centre and a radius. */
export type GeofenceShape = 'polygon' | 'circle';

export interface GeofencePoint { lat: number; lon: number }

export interface Geofence {
  id: string; name: string; shape: GeofenceShape; color: string; visible: boolean;
  speedLimitKmh: number | null;
  centerLat: number | null; centerLon: number | null; radiusM: number | null;
  polygon: GeofencePoint[] | null;
  alertOnEnter: boolean; alertOnExit: boolean; vehicleIds: string[];
  groupId: string | null; groupName: string | null;
}

/** A named set of zones (مجموعة الحدود الجغرافية): the form's group picker and the groups page. */
export interface GeofenceGroup {
  id: string; name: string; zoneCount: number; zoneIds: string[]; updatedAt?: string;
}

/** The sort keys the table endpoint accepts, mapped to its own columns. */
export type TableSortKey = 'name' | 'plate' | 'status' | 'speedKmh' | 'lastSeen' | 'simExpires' | 'group' | 'imei';
export type PageSize = 10 | 20 | 50 | 100 | 200;

/** One row of GET /vehicles/table: only the fields that endpoint fills. */
export interface VehicleTableRow {
  id: string; name: string; plate: string | null; groupId: string | null; groupName: string | null;
  status: VehicleStatus; online: boolean; speedKmh: number | null; ignition: boolean | null;
  imei: string | null; engineStatus: 'on' | 'off' | null; isExpired: boolean; active: boolean;
  deviceEnabled: boolean | null; lastSeenAt: string | null; lastPositionAt: string | null;
  simExpiresAt: string | null; batteryPct: number | null; address: string | null;
}

export interface VehicleTableResponse {
  rows: VehicleTableRow[]; total: number; page: number; pageSize: number; totalPages: number; generatedAt: string;
}

/** The per-user table settings the profile keeps. */
export interface VehiclesTablePrefs { columns: string[]; sort: TableSortKey; dir: 'asc' | 'desc'; pageSize: PageSize }

/** A landmark: a point with a name, an optional note and a pin glyph. */
export interface Landmark {
  id: string; name: string; description: string | null; icon: string;
  lat: number; lon: number; groupId: string | null;
}

/** A road: a coloured line drawn between points, in order. */
export interface Road {
  id: string; name: string; color: string; points: { lat: number; lon: number }[];
  groupId: string | null;
}

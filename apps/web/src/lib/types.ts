export type VehicleStatus = 'moving' | 'idle' | 'stopped' | 'offline';

/** Where the tracker gets its power, decided by the api from the last record's IO. */
export type PowerSource = 'vehicle' | 'battery' | 'unknown';

export interface PowerState {
  source: PowerSource;
  externalVoltageV: number | null;
  batteryVoltageV: number | null;
  batteryLevelPct: number | null;
}

export interface Vehicle {
  id: string; name: string; plate: string | null; type: string | null; speedLimitKmh: number;
  lat: number | null; lon: number | null; speedKmh: number | null; heading: number | null;
  ignition: boolean | null; lastPositionAt: string | null; status: VehicleStatus;
  batteryPct: number | null; address: string | null;
  power?: PowerState;
  // Dialog tabs (present once the vehicle is saved with them).
  groupName?: string | null; phone?: string | null;
  installDate?: string | null; simActivatedAt?: string | null; simExpiresAt?: string | null;
  registrationNo?: string | null; vin?: string | null; ownerName?: string | null;
  notes?: string | null; comment?: string | null;
  iconType?: string; iconColorMoving?: string; iconColorStopped?: string; iconColorOffline?: string;
  iconColorEngine?: string; iconColorBlocked?: string;
  gpsCheck?: boolean; detectMoveBy?: string; detectSpeedBy?: string;
  minMoveSpeedKmh?: number; fuelIncreaseThreshold?: number; fuelTheftThreshold?: number;
  trailColor?: string; trailLength?: number;
}

export type AlertType = 'overspeed' | 'geofence_enter' | 'geofence_exit';

export interface Alert {
  id: string; type: AlertType; vehicleId: string; occurredAt: string; createdAt: string; readAt: string | null;
  lat: number | null; lon: number | null; data: Record<string, unknown> | null;
  vehicle: { id: string; name: string; plate: string | null };
}

export interface Device {
  id: string; imei: string; model: string | null; protocol: string; vehicleId: string | null;
  lastSeenAt: string | null; enabled: boolean; vehicle: { id: string; name: string } | null;
}

export interface Trip {
  id: string; vehicleId: string; startedAt: string; endedAt: string | null; lastMovingAt: string | null;
  startLat: number; startLon: number; endLat: number | null; endLon: number | null; distanceM: number; maxSpeedKmh: number;
}

export interface TrackPoint { ts: string; lat: number; lon: number; speedKmh: number; heading: number }

export interface Geofence {
  id: string; name: string; centerLat: number; centerLon: number; radiusM: number;
  alertOnEnter: boolean; alertOnExit: boolean; vehicleIds: string[];
}

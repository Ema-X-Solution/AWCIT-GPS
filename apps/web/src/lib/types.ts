export type VehicleStatus = 'moving' | 'stopped' | 'offline';

export interface Vehicle {
  id: string; name: string; plate: string | null; type: string | null; speedLimitKmh: number;
  lat: number | null; lon: number | null; speedKmh: number | null; heading: number | null;
  ignition: boolean | null; lastPositionAt: string | null; status: VehicleStatus;
}

export type AlertType = 'overspeed' | 'geofence_enter' | 'geofence_exit';

export interface Alert {
  id: string; type: AlertType; vehicleId: string; occurredAt: string; createdAt: string; readAt: string | null;
  lat: number | null; lon: number | null; data: Record<string, unknown> | null;
  vehicle: { id: string; name: string; plate: string | null };
}

export interface Device {
  id: string; imei: string; model: string | null; protocol: string; vehicleId: string | null;
  lastSeenAt: string | null; vehicle: { id: string; name: string } | null;
}

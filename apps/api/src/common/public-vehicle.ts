/**
 * What a public share link may know about a vehicle: the rows the dashboard's vehicle card draws,
 * and nothing beside them.
 *
 * The card (apps/web/src/components/map/vehicle-popup.ts) is the whole contract, so this list is
 * kept to its rows: the position, the stop, the engine, the satellites, the odometer, the
 * coordinates, the altitude, the course, the driver's name, the device's model and protocol. What
 * the dashboard carries for its own screens is deliberately absent: the account, the phone, the
 * owner, the notes, the SIM, the IMEI and the rest of the vehicle record never leave the api on a
 * link anybody with the URL can open. The driver is a name only - the card shows a name, and the
 * driver's phone, email and RFID stay behind.
 *
 * Both the first read (shares.service.ts) and every live push (realtime.gateway.ts) build their
 * answer here, so a field cannot appear in one and be missing from the other.
 */
/** What the strip's rows print for the day, worked out by the caller that has the trips. */
export interface PublicCardDay {
  distanceM: number;
}

export interface PublicCardDevice {
  model: string | null;
  protocol: string | null;
}

export interface PublicCardDriver {
  name: string;
}

export function publicVehicleCard(
  vehicle: Record<string, unknown>,
  device: PublicCardDevice | null,
  day?: PublicCardDay | null,
): Record<string, unknown> {
  const io = (vehicle.io ?? {}) as Record<string, unknown>;
  const driver = vehicle.driver as { name?: string | null } | null | undefined;
  const driverName = driver && typeof driver.name === 'string' && driver.name.trim() ? driver.name : null;
  return {
    id: vehicle.id,
    name: vehicle.name,
    plate: vehicle.plate ?? null,
    lat: vehicle.lat ?? null,
    lon: vehicle.lon ?? null,
    speedKmh: vehicle.speedKmh ?? null,
    heading: vehicle.heading ?? null,
    lastPositionAt: vehicle.lastPositionAt ?? null,
    address: vehicle.address ?? null,
    ignition: vehicle.ignition ?? null,
    status: vehicle.status ?? null,
    satellites: vehicle.satellites ?? null,
    altitude: vehicle.altitude ?? null,
    stoppedSince: vehicle.stoppedSince ?? null,
    batteryPct: vehicle.batteryPct ?? null,
    // The strip's own rows: the car's speed limit, where its power comes from, and today's distance.
    speedLimitKmh: vehicle.speedLimitKmh ?? null,
    power: vehicle.power ?? null,
    distanceTodayM: day ? day.distanceM : null,
    // The odometer the card prints: the tracker's own counter, in metres.
    io: { io_16: io.io_16 ?? null, io_199: io.io_199 ?? null },
    driver: driverName ? { name: driverName } : null,
    device: device ? { model: device.model ?? null, protocol: device.protocol ?? null } : null,
  };
}

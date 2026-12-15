export type AttributeValue = number | boolean | string;

/** One GPS record in the shape every device adapter must produce. */
export interface NormalizedPosition {
  timestamp: Date;
  latitude: number;
  longitude: number;
  altitude: number;
  heading: number;
  /** Satellites in the fix. `null` when the protocol did not report a count. */
  satellites: number | null;
  speedKmh: number;
  /** False when the device had no valid GPS fix for this record. */
  gpsValid: boolean;
  attributes: Record<string, AttributeValue>;
}

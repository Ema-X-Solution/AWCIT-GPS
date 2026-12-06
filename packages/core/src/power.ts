import { AttributeValue } from './position';

/** Where a tracker gets its power. */
export type PowerSource = 'vehicle' | 'battery' | 'unknown';

export interface PowerState {
  source: PowerSource;
  /** Vehicle supply in volts (AVL IO 66), null when the device does not send it. */
  externalVoltageV: number | null;
  /** The device's own back-up cell in volts (AVL IO 67), null when not sent. */
  batteryVoltageV: number | null;
  /** Back-up cell charge in percent (AVL IO 113), null when not sent. */
  batteryLevelPct: number | null;
}

/**
 * External voltage at or above this is the vehicle's supply; below it the device
 * runs on its back-up cell.
 *
 * FMB920 manual: the device runs on an external supply of 6-30 V, and its
 * internal Li-Polymer cell is 3.75-3.90 V. 5 V sits in the gap between them: no
 * cell reaches it, and no working supply stays under it. The voltage ramps down
 * through this band for a moment when the supply is cut, which still lands on
 * the back-up cell, the right answer for that moment.
 */
export const EXTERNAL_POWER_MIN_MV = 5000;

const num = (v: AttributeValue | undefined): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

/**
 * Reads the power source from one record's IO attributes.
 *
 * A missing external voltage means the device does not report IO 66 at all, so
 * the power source is unknown and the dashboard shows nothing. A reported 0 (or
 * anything under the threshold) means the supply is gone and the device is on
 * its back-up cell.
 */
export function readPowerState(attributes: Record<string, AttributeValue> | null | undefined): PowerState {
  const externalMv = num(attributes?.externalVoltageMv);
  const batteryMv = num(attributes?.batteryVoltageMv);
  const levelPct = num(attributes?.batteryLevelPct);
  return {
    source: externalMv === null ? 'unknown' : externalMv >= EXTERNAL_POWER_MIN_MV ? 'vehicle' : 'battery',
    externalVoltageV: externalMv === null ? null : externalMv / 1000,
    batteryVoltageV: batteryMv === null ? null : batteryMv / 1000,
    batteryLevelPct: levelPct,
  };
}

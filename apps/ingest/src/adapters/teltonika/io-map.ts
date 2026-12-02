import { AttributeValue } from '@awcit/core';

/**
 * Teltonika IO element ids mapped to our attribute names.
 * Ids and units come from Teltonika's FMB920 parameter list; re-check them
 * against a real device before relying on a value in a new feature.
 */
const NAMED_IO: Record<number, { name: string; convert?: (v: number) => AttributeValue }> = {
  239: { name: 'ignition', convert: (v) => v === 1 },
  240: { name: 'movement', convert: (v) => v === 1 },
  21: { name: 'gsmSignal' },
  66: { name: 'externalVoltageMv' },
  67: { name: 'batteryVoltageMv' },
  68: { name: 'batteryCurrentMa' },
  113: { name: 'batteryLevelPct' },
  16: { name: 'totalOdometerM' },
  1: { name: 'digitalInput1', convert: (v) => v === 1 },
};

/** Every IO is kept under io_<id>; known ones also get a readable name. */
export function mapIo(id: number, value: number, into: Record<string, AttributeValue>): void {
  into[`io_${id}`] = value;
  const named = NAMED_IO[id];
  if (named) into[named.name] = named.convert ? named.convert(value) : value;
}

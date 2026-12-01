import { DeviceAdapter } from '@awcit/core';
import { TeltonikaAdapter } from './teltonika/teltonika.adapter';

/** TCP port -> adapter. To support a new device, add an adapter and a line here. */
export function buildAdapterPorts(basePort: number): Map<number, DeviceAdapter> {
  return new Map<number, DeviceAdapter>([[basePort, new TeltonikaAdapter()]]);
}

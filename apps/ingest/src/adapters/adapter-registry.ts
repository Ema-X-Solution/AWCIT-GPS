import { DeviceAdapter } from '@awcit/core';
import { Gt06Adapter } from './gt06/gt06.adapter';
import { TeltonikaAdapter } from './teltonika/teltonika.adapter';

/** TCP port -> adapter. To support a new device, add an adapter and a line here. */
export function buildAdapterPorts(basePort: number, gt06Port?: number): Map<number, DeviceAdapter> {
  const ports = new Map<number, DeviceAdapter>([[basePort, new TeltonikaAdapter()]]);
  if (gt06Port && !ports.has(gt06Port)) ports.set(gt06Port, new Gt06Adapter());
  return ports;
}

import { DeviceAdapter, ProtocolSession } from '@awcit/core';
import { Gt06Session } from './gt06.session';

/** Concox GT06 family (GT02/GT06/GT03, JV200 and the clones that speak the same frames). */
export class Gt06Adapter implements DeviceAdapter {
  readonly protocol = 'gt06';
  createSession(): ProtocolSession {
    return new Gt06Session();
  }
}

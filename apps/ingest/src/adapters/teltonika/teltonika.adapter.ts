import { DeviceAdapter, ProtocolSession } from '@awcit/core';
import { TeltonikaSession } from './teltonika.session';

export class TeltonikaAdapter implements DeviceAdapter {
  readonly protocol = 'teltonika';
  createSession(): ProtocolSession {
    return new TeltonikaSession();
  }
}

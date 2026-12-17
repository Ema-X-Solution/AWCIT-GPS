import { Injectable } from '@nestjs/common';
import { Socket } from 'node:net';

/**
 * Whether something is actually listening on a port.
 *
 * Configuration says what a deployment means to publish; it does not say that anything answers. The
 * difference matters exactly once, and expensively: an operator switches a protocol on, the dashboard
 * reports success, and the devices of that family never connect because the port was published to a
 * container that is not running. A TCP connect is the cheapest honest answer, and it needs no Docker
 * socket, no container runtime and no privileges - only the same network the devices use.
 *
 * It answers `false` for anything it cannot reach, including its own timeout: "I could not prove
 * something is listening" is not the same as "something is listening".
 */
@Injectable()
export class ListenerProbe {
  /** A connect attempt, not a request: nothing is sent, and the socket is closed as soon as it opens. */
  async probe(port: number, host = '127.0.0.1', timeoutMs = 500): Promise<boolean> {
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
    return new Promise<boolean>((resolve) => {
      const socket = new Socket();
      let settled = false;
      const finish = (answer: boolean): void => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(answer);
      };
      socket.setTimeout(timeoutMs);
      socket.once('connect', () => finish(true));
      socket.once('timeout', () => finish(false));
      socket.once('error', () => finish(false));
      socket.connect(port, host);
    });
  }
}

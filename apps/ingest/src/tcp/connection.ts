import { Socket } from 'node:net';
import { DeviceAdapter } from '@awcit/core';
import { FrameHandler } from '../processing/frame-handler.service';
import { KnownDevice } from '../persistence/device-repo.service';

/** One device connection: parses bytes, handles frames in order, writes replies. */
export class Connection {
  private readonly session;
  private device: KnownDevice | undefined;
  private imei: string | null = null;
  private queue: Promise<void> = Promise.resolve();
  /** Frames still waiting in the queue. */
  private pending = 0;
  /** The device hung up; the frames it already sent still get stored and answered. */
  private hungUp = false;

  constructor(
    private readonly socket: Socket,
    adapter: DeviceAdapter,
    private readonly handler: FrameHandler,
    idleTimeoutMs: number,
  ) {
    this.session = adapter.createSession();
    socket.setTimeout(idleTimeoutMs, () => socket.destroy());
    socket.on('data', (chunk) => this.onData(chunk));
    // The connection is half-open, so a device that hangs up is answered before we close our side.
    socket.on('end', () => { this.hungUp = true; if (this.pending === 0) socket.end(); });
    socket.on('error', () => socket.destroy());
  }

  private onData(chunk: Buffer): void {
    const frames = this.session.push(chunk);
    // Frames are handled one after another so acks stay in order.
    for (const frame of frames) {
      this.pending += 1;
      this.queue = this.queue.then(async () => {
        try {
          if (this.socket.destroyed) return;
          if (frame.kind === 'login') this.imei = frame.imei;
          const result = await this.handler.handle(frame, this.device, this.imei, this.socket.remoteAddress);
          if (result.device) this.device = result.device;
          if (result.reply) this.socket.write(result.reply);
          if (result.close) this.socket.end();
        } catch {
          // One failed lookup ends this session, not the process: the device reconnects and resends
          // what was never acknowledged.
          this.socket.destroy();
        } finally {
          this.pending -= 1;
          if (this.hungUp && this.pending === 0) this.socket.end();
        }
      });
    }
  }
}

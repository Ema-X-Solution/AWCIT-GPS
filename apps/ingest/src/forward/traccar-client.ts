import { Injectable, Logger } from '@nestjs/common';
import { ForwardConfig } from './forward.config';
import { TraccarDeviceJson, TraccarPositionJson } from './traccar-payload';

/**
 * The only part of Traccar we talk to: its HTTP API, with the service-account token. Kept behind this
 * class so swapping Traccar for another decoder later means rewriting this file, not the ingest path.
 */
@Injectable()
export class TraccarClient {
  private readonly log = new Logger(TraccarClient.name);

  constructor(private readonly config: ForwardConfig) {}

  /**
   * Positions Traccar stored for one device between two instants.
   *
   * The device id is required: without it Traccar answers with an empty list, which is how a replay
   * silently recovers nothing. Verified against 6.18.1 - `/api/positions?from&to` returns `[]` and
   * `/api/positions?deviceId=..&from&to` returns the whole window.
   */
  async positions(deviceId: number, from: Date, to: Date): Promise<TraccarPositionJson[]> {
    const query = new URLSearchParams({
      deviceId: String(deviceId),
      from: from.toISOString(),
      to: to.toISOString(),
    });
    const body = await this.get(`/api/positions?${query.toString()}`);
    if (!Array.isArray(body)) throw new Error('Traccar returned a position list that is not an array');
    return body as TraccarPositionJson[];
  }

  /**
   * Registers a device in Traccar and returns its id, or null when Traccar already knows that IMEI.
   *
   * This is what makes a device recoverable before it ever reports: the id exists as soon as it is
   * registered in AWCIT GPS, so a replay can ask Traccar for its positions even if the device's first
   * position arrived while our API was down. Traccar answers 400 on the unique IMEI constraint for a
   * device it already has, and that is not an error - it means no second device was created.
   */
  async createDevice(uniqueId: string, name: string): Promise<number | null> {
    const res = await fetch(`${this.config.replay.url}/api/devices`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.config.replay.token}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ name, uniqueId }),
      signal: AbortSignal.timeout(30_000),
    });
    if (res.ok) {
      const body = (await res.json()) as { id?: number };
      return typeof body.id === 'number' ? body.id : null;
    }
    // 400 is the duplicate: Traccar already holds this IMEI, so there is nothing to create and no id
    // to learn here. The forward path learns it from the device's first position.
    if (res.status === 400) return null;
    throw new Error(`Traccar answered ${res.status} creating a device`);
  }

  /** Traccar's device id to IMEI. Our own keys never use the Traccar id: it changes on a reinstall. */
  async devices(): Promise<Map<number, string>> {
    const body = await this.get('/api/devices');
    const map = new Map<number, string>();
    if (!Array.isArray(body)) return map;
    for (const device of body as TraccarDeviceJson[]) {
      if (typeof device.id === 'number' && typeof device.uniqueId === 'string') map.set(device.id, device.uniqueId);
    }
    return map;
  }

  private async get(path: string): Promise<unknown> {
    const url = `${this.config.replay.url}${path}`;
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${this.config.replay.token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) {
      // The token is never logged; the path without its query is enough to find the call.
      throw new Error(`Traccar answered ${res.status} for ${path.split('?')[0]}`);
    }
    return res.json();
  }
}

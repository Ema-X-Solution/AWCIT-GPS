/**
 * Which path a device's data may arrive on.
 *
 * A device is decoded by exactly one side: either our own socket listener (route `direct`) or
 * Traccar, which forwards what it decoded (route `gateway`). Accepting a record from the other side
 * means the same device is being decoded twice, and the two decoders disagree about the same fix -
 * one of them stores a position the other never saw, or the same position under two identities.
 *
 * The rule is a fact about the device, so it is checked against the device's own row rather than
 * inferred from the port or from the packet: a Teltonika that opens port 5023 is still a direct
 * device, and a GT06 forwarded to us is still a gateway device.
 *
 * Enforcement is switched on by `ROUTE_ENFORCEMENT=1`, and only after `scripts/db/classify-device-routes.mjs`
 * has run and a human has approved the result. Until then the rows still carry the migration's
 * `direct` default, which is a placeholder rather than a decision, and refusing data on it would stop
 * a device that works today. With the flag off, a mismatch is logged and stored; with it on, the
 * record is refused and the reason is reported.
 */

export type IngestPath = 'direct' | 'gateway';

/** True when routing is enforced. Read at call time, so a maintenance command can set it per process. */
export function routeEnforcementEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ROUTE_ENFORCEMENT === '1';
}

/** Whether a device whose row says `deviceRoute` may deliver on `path`. */
export function routeAllows(deviceRoute: string | null | undefined, path: IngestPath): boolean {
  return deviceRoute === path;
}

import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Optional per-device authentication, off by default.
 *
 * The honest starting point: the Teltonika codec-8 login frame carries only the IMEI, and Traccar
 * forwards whatever the device sent - neither path has a device credential to check today, so
 * anyone who knows an IMEI and can reach a device port can impersonate that tracker. This module
 * is the opt-in mitigation for devices that CAN present a secret (configured to send a
 * `deviceAuth` attribute with each record, where their protocol/firmware supports a custom
 * field), plus an IP allowlist for the direct socket, which has no field at all.
 *
 * Modes (`REQUIRE_DEVICE_AUTH`):
 *   unset / `0`  off - exactly today's behaviour; existing devices are unaffected.
 *   `audit`      count and log records that would be refused, but accept them. The rollout step:
 *                provision secrets, watch the audit count reach zero, then enforce.
 *   `1`          enforce - a device with no provisioned secret, or a record whose presented
 *                secret does not match, is refused (and dead-lettered) on the forward path;
 *                direct-socket logins are refused unless the source IP is allowlisted.
 *
 * Only the SHA-256 hash of a device's secret is stored (`devices.auth_secret_hash`); the secret
 * itself is never stored, logged or kept in position attributes. See docs/DEVICE-AUTH.md.
 */
export type DeviceAuthMode = 'off' | 'audit' | 'enforce';

export function deviceAuthMode(env: NodeJS.ProcessEnv = process.env): DeviceAuthMode {
  const value = (env.REQUIRE_DEVICE_AUTH ?? '').trim().toLowerCase();
  if (value === '1' || value === 'true' || value === 'enforce') return 'enforce';
  if (value === 'audit') return 'audit';
  return 'off';
}

export const hashDeviceSecret = (secret: string): string =>
  createHash('sha256').update(secret).digest('hex');

/** Constant-time comparison of the presented secret's hash against the stored hash. */
export function verifyDeviceSecret(presented: string | undefined, storedHash: string | null | undefined): boolean {
  if (!presented || !storedHash) return false;
  const a = createHash('sha256').update(presented).digest();
  let b: Buffer;
  try {
    b = Buffer.from(storedHash.trim().toLowerCase(), 'hex');
  } catch {
    return false;
  }
  return b.length === a.length && timingSafeEqual(a, b);
}

export type DeviceAuthVerdict = 'ok' | 'unprovisioned' | 'missing-secret' | 'bad-secret';

export function deviceAuthVerdict(
  storedHash: string | null | undefined,
  presented: string | undefined,
): DeviceAuthVerdict {
  if (!storedHash) return 'unprovisioned';
  if (!presented) return 'missing-secret';
  return verifyDeviceSecret(presented, storedHash) ? 'ok' : 'bad-secret';
}

/**
 * The direct socket's only credential-shaped fact: where the connection came from. Exact addresses
 * from `DEVICE_AUTH_DIRECT_IP_ALLOWLIST` (comma separated); an IPv4-mapped IPv6 form is read as
 * the IPv4 address it carries. Empty list allows nobody - in enforce mode that closes the direct
 * listener to logins, which is the correct default for a protocol with no authentication.
 */
export function directIpAllowed(remoteAddress: string | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!remoteAddress) return false;
  const normalize = (ip: string) => ip.trim().toLowerCase().replace(/^::ffff:/, '');
  const allowed = (env.DEVICE_AUTH_DIRECT_IP_ALLOWLIST ?? '')
    .split(',')
    .map(normalize)
    .filter(Boolean);
  return allowed.includes(normalize(remoteAddress));
}

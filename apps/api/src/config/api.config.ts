/**
 * The device ports a deployment declares as published, from a comma separated list.
 *
 * An empty value - including one set to nothing on purpose - is an empty list: the deployment
 * publishes no device port, and every activation is refused until it says otherwise. That is why the
 * compose files use `${VAR-default}` and not `${VAR:-default}`: with the colon, an operator who
 * deliberately sets the variable to nothing would silently get the default back, and a deployment
 * that publishes nothing would claim it publishes 5027 and 5023.
 */
export function parsePublishedPorts(raw: string | undefined): number[] {
  return (raw ?? '')
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((port) => Number.isInteger(port) && port > 0);
}

/**
 * A vehicle with no update for this long shows as offline.
 *
 * A parked Teltonika reports every ten minutes, so a window of one report (600 s, the old default)
 * made a healthy vehicle read offline for the minute between the cutoff and the next record - and a
 * single late or lost packet kept it offline for a whole period. Three reporting periods is the
 * shortest window that survives one missing record, and it is still far inside the platform's own
 * behaviour, where a tracker silent for over an hour still counts as connected.
 */
const OFFLINE_AFTER_SECONDS = Number(process.env.OFFLINE_AFTER_SECONDS ?? 1800);

/**
 * How long a device still counts as connected after its last packet.
 *
 * Never shorter than the offline window: when presence was 900 s and offline 600 s, one screen could
 * call a vehicle connected while another called the same vehicle offline, which is the contradiction
 * the list and the device window showed. The two are one window now, and a deployment that wants a
 * stricter connection light sets both through the same value.
 */
const PRESENCE_SECONDS = Math.max(Number(process.env.PRESENCE_SECONDS ?? OFFLINE_AFTER_SECONDS), OFFLINE_AFTER_SECONDS);

export const apiConfig = {
  port: Number(process.env.API_PORT ?? 4000),
  jwtSecret: process.env.JWT_SECRET ?? '',
  /**
   * How many proxies stand in front of the api. The caller's address is read that many hops back in
   * X-Forwarded-For; with 0 every visitor shares the proxy's address, and so shares one login limit.
   */
  trustProxyHops: Number(process.env.API_TRUST_PROXY_HOPS ?? 1),
  jwtExpiresIn: '12h' as const,
  databaseUrl: process.env.DATABASE_URL ?? '',
  /**
   * Origins, besides this host, whose cookie writes are allowed.
   *
   * A cookie write is refused unless the Origin's host matches the request's Host, which is the
   * protection against another site driving the session. A proxy that rewrites Host - the dashboard's
   * own `/api` rewrite does, and so does any front proxy that does not pass it through - makes the
   * two differ for a request that is genuinely same-site, so the deployment names its own origin here.
   * Empty means same-host only.
   */
  allowedOrigins: (process.env.API_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  /**
   * The host an installer points a device at, when it is not the host the dashboard is served from.
   *
   * The activation screen shows a server address next to the protocol's port, and that address has to
   * be the one a device can reach. Deriving it from the browser is right only while the dashboard and
   * the device endpoint share a name; a deployment that separates them names the device host here.
   * Empty means "the host the operator is on", which is what awcit.tech is today.
   */
  deviceEndpointHost: (process.env.DEVICE_ENDPOINT_HOST ?? '').trim(),
  /**
   * Where the API reaches each protocol's device port from inside the deployment.
   *
   * The API runs in its own container, so `127.0.0.1` is the API container, not the host and not the
   * listener: a readiness check against it would measure nothing. This names the address that really
   * answers - the compose service that owns the port (`traccar` for both, since 2026-12-22) -
   * as `protocol=host` pairs. A protocol with no entry here is not configured, and readiness refuses
   * it rather than probing a default nobody chose.
   *
   * Never taken from a request: an operator cannot make the API connect somewhere by asking it to.
   */
  deviceProbeHosts: (process.env.DEVICE_PROBE_HOSTS ?? 'teltonika=traccar,gt06=traccar').trim(),
  /**
   * The device ports this deployment actually publishes to the outside, comma separated.
   *
   * A fact about the host, not about a manifest: `manifest.public` says a protocol's port is meant to
   * be public, and this says this deployment publishes it. An internal TCP connect proves neither -
   * a port reachable between containers on a private network can still be closed to the internet -
   * so publication is named here explicitly, and an empty value means "nothing is published".
   */
  publishedDevicePorts: parsePublishedPorts(process.env.DEVICE_PUBLISHED_PORTS),
  /**
   * Where this api reads the Traccar account's device allowance from, and which account.
   *
   * The limit is a fact about the account, so it is read from the account rather than configured
   * here. Empty values mean "not configured": the devices screen then reports the capacity as
   * unknown instead of inventing a number. The token is never returned by an api response and never
   * logged.
   */
  traccarUrl: (process.env.TRACCAR_URL ?? '').trim(),
  traccarToken: (process.env.TRACCAR_TOKEN ?? '').trim(),
  traccarAccountId: Number(process.env.TRACCAR_ACCOUNT_ID ?? '') || null,
  /** A vehicle with no update for this long shows as offline. */
  offlineAfterSeconds: OFFLINE_AFTER_SECONDS,
  /**
   * How long a device still counts as connected after its last packet. "Connected" in the table,
   * the vehicle panel and the filters is device presence, not the age of its last position: a
   * tracker that stopped calling stays green for this window and then turns red, where the old
   * rule kept it green for the whole offline window on the strength of its last position.
   * The same window as offline by default, so the connection light and the state word can never
   * disagree. A device's own socket is the honest source for this, and it is not something the api
   * can see today.
   */
  presenceSeconds: PRESENCE_SECONDS,
  /**
   * Notifications that reach a browser or an app: off until a key pair exists.
   *
   * One switch, not six. A VAPID key pair and the address that owns it are what a push is signed
   * with, so without both halves and a subject there is nothing to send with: the feature reports
   * itself unconfigured, the browser is never asked for permission, no request leaves the process,
   * and every screen behaves exactly as it does today. The FCM block is the second transport, used
   * for the apps that arrive later and for a browser whose endpoint is FCM's; it is optional, and a
   * deployment with only the VAPID pair still reaches Chrome and Firefox.
   *
   * `privateKey` and `fcmPrivateKey` never leave the server and are never logged. `publicKey` is
   * public by design: it is the value the browser subscribes with, and the only one it ever sees.
   */
  push: {
    publicKey: (process.env.WEB_PUSH_VAPID_PUBLIC_KEY ?? '').trim(),
    // A PEM pasted into a .env file keeps its newlines escaped; they are put back here, once.
    privateKey: (process.env.WEB_PUSH_VAPID_PRIVATE_KEY ?? '').replace(/\\n/g, '\n').trim(),
    subject: (process.env.WEB_PUSH_SUBJECT ?? '').trim(),
    fcmProjectId: (process.env.FCM_PROJECT_ID ?? '').trim(),
    fcmClientEmail: (process.env.FCM_CLIENT_EMAIL ?? '').trim(),
    fcmPrivateKey: (process.env.FCM_PRIVATE_KEY ?? '').replace(/\\n/g, '\n').trim(),
    /** The two addresses a push is delivered through, named here so a test can point them at itself. */
    fcmUrl: (process.env.FCM_URL ?? 'https://fcm.googleapis.com').trim().replace(/\/$/, ''),
    oauthUrl: (process.env.FCM_OAUTH_URL ?? 'https://oauth2.googleapis.com/token').trim(),
    /** How long a push service may hold a notification nobody has received yet. */
    ttlSeconds: Number(process.env.WEB_PUSH_TTL_SECONDS ?? 3600) || 3600,
  },
};

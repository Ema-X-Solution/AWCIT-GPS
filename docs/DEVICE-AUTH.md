# Device authentication (optional, off by default)

## The limit this works within

A tracker is identified by the IMEI (or serial) it claims. The Teltonika codec-8 login frame
carries only that identifier, and Traccar forwards whatever the device sent — neither path has a
device credential today. Anyone who knows a device's IMEI and can reach a device port
(5027/5023, or the direct listener if it is ever re-enabled) can impersonate that tracker:
inject positions, and fake command replies. No server-side change can give the Teltonika
protocol a credential it does not have. What can be done is opt-in, per deployment:

1. **Per-device secret on the forward path**, for devices whose firmware/protocol can be
   configured to send a custom `deviceAuth` attribute with each record.
2. **Source-IP allowlist on the direct socket**, which has no field at all — typically the
   private APN/VPN egress the fleet arrives from.
3. **Network placement** (not code): keep device ports reachable only from the APN/VPN or the
   carrier ranges the fleet actually uses. This remains the strongest control for devices that
   cannot present a secret.

## Turning it on

`REQUIRE_DEVICE_AUTH` in the ingest environment (`.env.ingest`):

| Value | Behaviour |
| --- | --- |
| unset / `0` | Off. Exactly the previous behaviour; existing devices are unaffected. |
| `audit` | Records/logins that would be refused are counted (`deviceAuth.auditFailures` in the forward `/metrics`) and logged, but accepted. |
| `1` | Enforced. Forward records from a device with no provisioned secret, or presenting a wrong/missing secret, are refused and dead-lettered with reason `device-auth`; command replies likewise. Direct-socket logins are refused unless the source IP is in `DEVICE_AUTH_DIRECT_IP_ALLOWLIST` (comma-separated exact addresses; empty allows nobody). |

Rollout: provision secrets (below), set `audit`, watch the audit count and the logs until the
fleet presents correctly, then set `1`. Flipping straight to `1` with unprovisioned devices
refuses their data — by design, and visible in the dead-letter table, not silent.

## Provisioning a device secret

Generate a long random secret per device, configure the device to send it as the `deviceAuth`
attribute, and store only its SHA-256 hash:

```bash
printf '%s' "$SECRET" | node scripts/db/hash-device-secret.mjs
# then, on the server database:
#   UPDATE devices SET auth_secret_hash = '<hash>' WHERE imei = '<imei>';
```

The presented secret is stripped before storage: it never lands in position attributes, command
reply attributes, logs, or dead-letter payloads (those redact secret-looking keys). Comparison
is constant-time over the hashes. Rotating a secret means updating the device and the hash;
replayed history recorded under the old secret will fail auth after rotation and be
dead-lettered, so rotate during a window where replay is not expected to recover old records.

## What this does not do

- It does not authenticate a Teltonika device that cannot send a custom attribute — for those,
  the allowlist and network placement are the controls, and the IMEI remains a claim.
- It does not authenticate Traccar itself beyond the existing `FORWARD_SECRET` shared secret on
  the forward endpoint.
- Audit mode is a measurement step, not a control: data is still accepted.

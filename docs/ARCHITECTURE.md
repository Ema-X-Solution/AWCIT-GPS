# AWCIT GPS architecture

This is an npm workspaces repository on Node 24. Start with [the agent instructions](../AGENTS.md). The root package owns shared scripts, dependency overrides and the lockfile.

## Ownership

| Workspace | Owns | Internal package dependencies |
| --- | --- | --- |
| apps/web | Next.js routes, presentation, feature hooks and browser clients | Browser-safe core exports only |
| apps/api | NestJS HTTP API, permissions, reports and WebSocket delivery | core, db |
| apps/ingest | TCP sessions, device adapters, position storage, trips and alerts | core, db |
| packages/core | Shared contracts and domain utilities | None |
| packages/db | Prisma schema, migrations, client factory and retention | core |

Never import source from a sibling workspace. Import packages by their public names. The browser calls the HTTP API and listens on the authenticated socket. It must never receive database credentials or server-only imports.

## Where a change belongs

1. For a new API capability, add a DTO, controller method, service method and module registration under apps/api/src/&lt;feature&gt;. Preserve endpoint names, guards, public response shapes and HTTP codes. Use Prisma transactions for related writes that must succeed together. The shared HTTP interceptor maps known constraint errors. Use mapPrismaError for feature-specific messages. Unknown errors must remain visible to server diagnostics.
2. For UI changes, keep app routes as composition points. For example, SharingPage renders controls, useSharing owns state and requests, and lib/shares owns reusable share helpers. Keep UI-only refs in the view. Handle loading, failure, empty data and cancellation distinctly. Report success only after the write succeeds. Use translations across supported locales. Keep Leaflet and its plugins behind client-only loading. Map layer constants belong in layer-options.ts.
3. For a device feature, decode in apps/ingest/src/adapters, normalize against the core contract, and persist through ingest services. Register adapters in adapter-registry.ts. Keep acknowledgements consistent with persistence, and test retransmission, reconnect and out-of-order samples. Preserve the device/time uniqueness constraint. Keep GPS times in UTC and apply local time explicitly at report boundaries.
4. For schema changes, create a forward migration in packages/db/prisma/migrations. Review partitions, retention, backfill cost, and compatibility with both deployment slots. Include rollback or recovery steps. Coordinate contracts before deploying consumers.

## Permissions and operations

REST queries and live notifications must independently validate the user's current scope. Test two viewers with disjoint fleets, an admin, revocation while connected and expired access. No permission lookup failure may enable delivery. Review public sharing separately.

The current deployment uses one ingest process. Per-vehicle queues and recent state are process-local. Open trips and overspeed state persist in PostgreSQL. Adding replicas requires stable vehicle ownership, failover fencing and recovery tests for duplicate trips and alerts. A local simulation does not certify production capacity. Check a real tracker, network routing, disks, backups and restore before rollout.

## Automated boundaries

Run `npm run check:architecture` from the root. CI checks static imports, re-exports and literal dynamic imports in workspace TypeScript. It checks workspace dependencies, database imports in new API controllers, and direct API-client imports in the migrated UI views. The script contains a baseline for six older controllers. Remove entries as they migrate. Do not add exceptions to make a build pass.

Reviewers still check dynamic resolution, authorization semantics, transactions, error handling, UI behavior, and performance. A passing import check cannot establish these properties.

## Verification

Use an isolated checkout and a disposable local PostgreSQL database with a name ending in _test. The connection URL must have no query parameters. Integration suites erase data. Never use a production URL. CI uses PostgreSQL 16. In a clean shell set AWCIT_TEST_DATABASE_URL to the disposable URL first.

```bash
npm ci
npm run check:architecture
npm run build:libs
DATABASE_URL="${AWCIT_TEST_DATABASE_URL:?set a disposable test URL}" npm run db:migrate
npm run build
npm test
npm run build -w @awcit/web
npm audit
git diff --check
```

With both database variables unset, database suites are skipped. Record that limit explicitly. For web changes exercise the affected routes, RTL, narrow screens, failure states and retry. For ingestion changes verify counts, vehicle associations, live updates, restart and retransmission. Keep test credentials, captures and local outputs out of Git.

## Architecture decisions

For each approved boundary change add a dated entry here with the owner decision, affected workspaces, alternatives, migration, verification, rollback and any required changes to the automated checks.

### 2026-12-16 — Position attributes: the standard map, and a frozen identity (approved by the owner)

- **Decision (owner, 2026-12-16):** a forwarded record is read through Traccar's standard attribute
  keys (`batteryLevel`, `odometer`, `fuelLevel`, `fuel`, `rssi`, `driverUniqueId`, `vin`) with
  Teltonika's `io113` kept as the first source for the battery percentage, everything unmapped kept
  under `raw.` within stated bounds, and zero kept apart from absent. The record's identity continues
  to be hashed from the five values both ingest paths agreed on, computed from the same source keys as
  before, so a richer card never turns a stored record into two. Phase 1 of
  `docs/PROTOCOL-SUPPORT-PLAN.md`, described in `docs/POSITION-ATTRIBUTES.md`.
- **Affected workspaces:** `packages/core` (the attribute contract, the bounds, the reported-value
  rules), `apps/ingest` (`traccar-payload.ts`). No schema change, no API change, no Traccar change.
- **Alternatives considered:** adding `batteryLevel` to `batteryLevelPct` inside the identity (the
  first replay would duplicate every stored record, because the identity is in the primary key);
  bumping the identity to a v3 (same duplicate on every replayed row, plus a second namespace to keep
  reading); dropping the raw bag entirely (the data a future family needs, thrown away today);
  stringifying non-scalar values into `raw.` (a nested object is not a sensor reading).
- **Migration:** none. Rows already stored keep the attributes they were written with; the map applies
  to records that arrive from now on.
- **Verification:** `packages/core/test/attributes.test.ts` (zero vs absent, the four bounds, media
  never stored), `apps/ingest/test/forward-attributes.test.ts` (three families against pinned
  pre-change fingerprints, precedence, bounds through the payload, identity unaffected by a new
  sensor), `apps/ingest/test/forward-attributes.e2e.test.ts` (an old row stays one row when the same
  position is ingested again).
- **Rollback:** revert the branch. Nothing in the database depends on the new attributes, and the
  identity was never changed, so a revert leaves every row recognisable.

### 2026-12-16 — The protocol catalog, and what "supported" means (approved by the owner)

- **Decision (owner, 2026-12-16):** the registry holds every protocol Traccar can decode, generated
  from the pinned tag's own source, and the four states `catalogued` / `enabled` / `tested` /
  `verified` are kept apart. Only an enabled protocol can be used to register a device, and a model
  the catalog knows under another protocol is refused. A forwarded record's protocol is compared with
  the device's registered one (`PROTOCOL_ENFORCEMENT`, off by default). Phase 0 of
  `docs/PROTOCOL-SUPPORT-PLAN.md`, implemented in `docs/PROTOCOL-CATALOG.md`.
- **Affected workspaces:** `packages/protocols` (generated catalog, overlay, registry), `apps/api`
  (`/protocols`, device create/update validation), `apps/ingest` (protocol check on the forward path,
  which is also the replay path), `packages/db` (migration 0035: lifecycle and the catalog's facts),
  `scripts/db` (the catalog importer and the sync).
- **Alternatives considered:** a hand-written list of the protocols we support (goes stale silently,
  and nobody can say which version of Traccar it describes); a reserved port block (5100-5119 are all
  real protocol defaults in this version, so reserving them would collide with the catalog it was
  meant to protect); enabling a protocol without an overlay entry (no identity rule, no models, no
  evidence: a device row that can never report).
- **Migration:** additive. Five columns on `protocols`, no row rewritten, no change to `devices` or
  `positions`. The default lifecycle for existing rows is `enabled` so a deployment that runs the
  migration before the sync does not refuse to create a device in the meantime.
- **Verification:** `apps/api/test/protocol-catalog.test.ts` (catalog matches the table, counts, four
  states, ports, registration refusals, model resolution), `apps/ingest/test/forward-protocol-check.test.ts`
  (match, absent, mismatch with the flag on and off, a batch that disagrees),
  `scripts/db/test/import-traccar-catalog.test.mjs` (generator, determinism, `--check`, an
  unreadable tree), plus the sync against a disposable database (275 rows, then 0 drift, then drift
  on a hand-edited row).
- **Rollback:** revert the branch; the columns are additive and the two protocols keep working from
  the registry, which never read them. `PROTOCOL_ENFORCEMENT` stays unset throughout.

### 2026-12-15 — Traccar as decode-and-forward gateway (approved by the owner)

- **Decision (owner, 2026-12-15, via the main agent):** Traccar runs as the pinned official image
  (`traccar/traccar:6.18.1`, unmodified, configuration only) next to `apps/ingest`. It decodes device
  protocols and forwards each position as JSON to a new endpoint in `apps/ingest`; a replay job in the
  same workspace reads Traccar's stored positions for anything the endpoint never received. Our
  database stays the only source of truth for trips, reports and the map. Local tests and a branch
  only: nothing merges, nothing deploys, the production port 5027 is untouched.
- **Affected workspaces:** `apps/ingest` (new `src/forward`: endpoint, replay, Traccar client, payload
  mapping), `packages/db` (migration 0014: `positions.fingerprint`, `positions.traccar_position_id`),
  `deploy/traccar` (compose file, Traccar configuration, one-shot protocol setup), `docs/DEVICE-LAYER.md`.
- **Alternatives considered:** holding the device acknowledgement in our own TCP listener (only way to
  make a device resend, but it means writing every device protocol ourselves); Traccar with an
  in-memory database (positions are lost on restart, so a replay has nothing to read); relying on
  `forward.retry` alone (it retries ~100 s, in memory, and the device is acknowledged before the
  forward is attempted, so a longer API outage loses positions permanently).
- **Migration:** additive. Both new columns are NULL for every position written by the device socket;
  the two unique indexes are on (fingerprint, ts) and (traccar_position_id, ts) because PostgreSQL
  requires the partition key in a unique index on a partitioned table. No backfill.
- **Verification:** `apps/ingest/test/forward-payload.test.ts` (mapping, fingerprint, rejects) and
  `apps/ingest/test/forward.e2e.test.ts` (dedupe on a repeat, batch, unregistered and disabled devices,
  wrong secret, timestamp collision) against a disposable local database; then a real Traccar 6.18.1
  container-free run (JRE 21 + PostgreSQL) with the load simulator in `scripts/loadtest`.
- **Rollback:** stop the Traccar container. Devices on the old path never moved; a device that did move
  goes back with one port change in Teltonika Configurator. Nothing in our schema or code is required
  for the rollback.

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

An account that is not an admin reads what belongs to the vehicles shared with it, on every screen: alerts
and their rules, commands, schedules and templates, drivers, tasks, zones and the summary. A list that also
takes vehicles from the caller intersects them with the scope through `scopedVehicleIds`; two `vehicleId`
filters spread into one `where` replace each other. A zone or a task tied to no vehicle is the admin's.
Saved reports belong to the account that saved them. `apps/api/test/access-scope.e2e.test.ts` asks every
list as two customers; a new list is added there.

The api reads the caller's address one proxy back (`API_TRUST_PROXY_HOPS`, default 1). A deployment with
another proxy in front of nginx has to raise it, or every visitor shares one sign-in limit.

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

### 2026-12-25 — Sessions that can be ended, and a content policy for the web (proposed in PR 265)

- **Decision:** requested in the PR that carries it; merging it is the owner's approval. A session token
  carries the account's `session_version` and its own id. Signing out records the hash of that one token
  in `revoked_sessions`; a password change, or an admin's reset, raises `session_version` and ends every
  session of the account. The guard and the live socket read both, so either takes effect at once.
- **Affected:** `packages/db` (migration 0062), `apps/api` (auth, users, realtime), `apps/web` (password
  dialogs, response headers), the deploy workflow and the canonical proxy file.
- **Alternatives:** raising the version on sign-out as well was rejected, because it signs a person out of
  their other devices, and an account shared by a customer's staff out for everyone. Sessions stored in
  full would replace the token instead of ending it early.
- **Migration:** additive, so the slot serving before the release keeps working. Tokens signed by it carry
  no version and count as version 0: nobody is signed out by the release.
- **Rollback:** the previous image ignores the column and the table. While it serves, a session that was
  ended earlier is valid again until its 12 hours are over; rotate `JWT_SECRET` if that matters.
- **Web policy:** `apps/web/next.config.mjs` lists the outside hosts a page may read. A new map or
  geocoding host has to be added there.
- **On the server, by hand:** `deploy/proxy/awcit-https.conf` is a canonical copy and is not applied by a
  release; `DEPLOY_KNOWN_HOSTS` is a repository secret holding the server's verified host key.
- **Verification:** `apps/api/test/session-revocation.e2e.test.ts`, and the pages opened in a browser under
  the policy with the map tiles loading and no violation reported.

### 2026-12-22 — Teltonika decoded by Traccar, on the same port 5027 (requested by the owner)

- **Decision (owner, 2026-12-22, via the main agent):** Teltonika stops being decoded by our own socket
  listener and is decoded by the Traccar gateway, **on the same TCP port 5027**. The client's devices
  keep the address and the port they were configured with; nothing is sent to a device. The ingest stops
  publishing 5027 in the same release, so exactly one process binds it, and Traccar forwards each
  position to the ingest endpoint exactly as it does for GT06 on 5023. The Teltonika decoder stays
  compiled into `apps/ingest` as the rollback path, and the manifest is what decides whether it listens.
- **Affected workspaces:** `packages/protocols` (the Teltonika manifest: `decoder: traccar`,
  `route: gateway`, port unchanged), `apps/ingest` (a build with no protocol of its own opens no
  listener instead of refusing to start; the socket stays testable), `apps/api` (the readiness probe
  asks Traccar for 5027), `docker-compose.yml` (no device port on the ingest),
  `deploy/traccar` (5027 published; the one-shot init enables `teltonika:5027,gt06:5023`),
  `docs/TELTONIKA-VIA-TRACCAR.md` (deployment, comparison and rollback).
- **Alternatives considered:** a second port for Teltonika (the client's devices are already configured
  for 5027 and reconfiguring them is a field visit per vehicle); keeping both decoders reachable (two
  processes cannot bind one port, and the second to start would fail silently for the devices);
  deleting the socket decoder once Traccar carries the protocol (it is the rollback, and the owner's
  condition is that it stays until the two production cars have reported through the gateway and the
  before/after comparison is accepted).
- **Migration:** none. No schema change, no row rewritten: the route of an existing device is flipped by
  `scripts/db/classify-device-routes.mjs`, which is a deployment step with its own dry run.
- **Verification:** `apps/ingest/test/adapter-registry.test.ts` (a build whose protocols are all
  Traccar's opens nothing, and the socket rules still hold for a protocol we decode),
  `apps/api/test/protocol-catalog.test.ts` (5027 is Traccar's, the port does not move),
  `deploy/test/init-protocols.test.mjs` and `scripts/db/test/check-ports.test.mjs` (both device ports
  are published by the Traccar file and by nothing else), and the lab run recorded in
  `docs/TELTONIKA-VIA-TRACCAR.md` (a simulated Codec 8 device through a real Traccar 6.18.1 and the
  ingest endpoint, compared field by field with the direct decoder).
- **Rollback:** three steps, in `docs/TELTONIKA-VIA-TRACCAR.md`: restore the Traccar compose file
  without 5027, redeploy the previous image (the reverted manifest makes Teltonika `direct` again), and
  flip the routes back. No position, trip or alert is deleted by any of them.

### 2026-12-22 — Forwarding to Electron AVL (PB), on a branch only (requested by the owner)

- **Decision (owner, 2026-12-22, via the main agent):** AWCIT pushes the positions of chosen vehicles to
  Electron AVL, the partner platform PB reads its trucks on, following the partner's own guide
  (Electron AVL Provider API v1.1). Which vehicles are forwarded is decided by their **group**: a group
  carries the entity it belongs to and an `electron_enabled` switch, so a car added to a switched-on
  group reports and a car taken out of it stops, with no second step. One nullable per-car exception,
  `vehicles.electron_unit_id`, overrides the IMEI as the partner's unit id. The partner's rate rule is
  applied where the queue is written (one event per 30 s while the vehicle is working, one per hour
  while it is off, measured between event times), and a report it skips leaves no row at all. The event is written
  to a new queue, `electron_outbox`, in the same transaction as the position, and drained by a worker
  behind two switches (`ELECTRON_ENABLED`, and `ELECTRON_DRY_RUN` which is on by default). Branch
  `feat/pb-electron-avl` only: nothing merges, nothing deploys, and no request is sent to the partner -
  the review is the dry run.
- **Affected workspaces:** `packages/db` (migration 0049: two columns on `vehicle_groups`, one on
  `vehicles`, and the queue table), `apps/ingest` (`src/electron/*`, the position write, the module),
  `docs/ELECTRON-AVL.md`.
- **Alternatives considered:** a per-vehicle mapping table (owner decision, 2026-12-22 03:08: the fleet
  list changes far more often than the decision to report it, and marking cars one by one is a step
  somebody forgets; the group is what the dashboard already organises cars by); sending straight from the position write (a
  partner outage would then slow the ack that devices wait for, and a failed send would have to be
  invented a queue after the fact); a retry that ignores the 24 hour window (the partner refuses those
  events whatever we do, so the retry only takes batch slots from positions that could still arrive).
- **Migration:** additive. A nullable `entity`, a boolean that defaults to off, a nullable
  `electron_unit_id`, and the queue table. No existing column or row is rewritten and `positions` is not
  touched. Rollback is dropping the three columns and the queue table, or reverting the branch: nothing
  else reads them.
- **Verification:** `apps/ingest/test/electron-payload.test.ts` (the guide's example reproduced field by
  field; a field we do not hold is absent, not 0), `electron-client.test.ts` (every status code in the
  guide against a real HTTP server, and the retry rule for each), `electron-forwarder.test.ts` (the
  pass, the dry run, the retry schedule, expiry), `electron-enqueue.test.ts` (the queue write happens
  inside the positions transaction, and not at all with the switch off), `electron-outbox.e2e.test.ts`
  (a real PostgreSQL: a car in a switched-on group is queued, a car in a switched-off group or in none
  is not, taking a car out of the group stops it, the per-car unit id override, the rate rule's four
  cases (10 s apart keeps one, 31 s keeps both, 30 min stopped keeps one, 61 min stopped keeps both),
  the unique key, the leased claim, the backfill). The dry run was executed against a migrated database and produced the events in
  `docs/ELECTRON-AVL.md`'s table, with no request sent.
- **Rollback:** revert the branch; `ELECTRON_ENABLED` stays unset, so no queue row is written and the
  worker never starts.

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

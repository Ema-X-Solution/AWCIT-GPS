# Protocol routing and identifiers: acceptance status

Scope: branch `feat/protocol-routing` only. Not merged, not deployed, no server setting changed.
Everything below was measured on this branch, on Node 24.9 against PostgreSQL 16 (local, migrated
through 0033), with a mocked Traccar client. The one exception is the device correction of
2026-12-15, which was applied to the live server with Amr's written approval and is recorded at
`/root/awcit-audit/2026-12-15-traccar-device-id-9-correction.md`.

Legend: **tested** = a test in the repo fails if this stops working, and it was run in this session.
**not tested** = implemented but nothing exercises it, or it needs the real server.

## 1. Single source of truth

| Item | Status |
| --- | --- |
| `packages/protocols` registry holds protocol, decoder, route, listener port, identifier type, models | tested (used by the classifier, the API device writer and the sync script) |
| Catalog tables are a projection written by `scripts/db/sync-protocols.mjs` | tested: first `--apply` wrote 8 rows (2 protocols, 6 models), second wrote 0, drift 0 both before and after |
| Idempotent, drift-detecting | tested: a hand-edited row is reported as `drift` with its kind, never silently trusted |
| A new model needs no writer change | tested: models are rows in `device_models`, written by the sync script |

Not tested: nothing runs the sync automatically at deploy; it is a command someone runs.

## 2. Existing-device inventory and dry run before activation

| Item | Status |
| --- | --- |
| Classifier decides per device from protocol + Traccar's own table, never from `traccar_device_id` alone | tested on a local copy of the two real devices against a simulated Traccar: Teltonika → `direct`, GT06 → `gateway` (id 2, uniqueId 869000000000555) |
| Undecided devices are listed and left alone | tested: an undecided device has `route: null` and `--apply` skips it |
| A stale Traccar mapping is proposed, not silently cleared | tested: with the old `traccar_device_id = 9` restored, the dry run reports `proposedCorrections [{imei 869000000000123, clearTraccarDeviceId 9}]`; after `--apply` a second dry run proposes nothing |
| The live inventory was corrected | done with his approval: `traccar_device_id` 9 → NULL, 72 positions unchanged (digest `94cafd32…` before and after), GT06 untouched |
| Proof that the existing GT06 device still works after the migration | **not tested**: needs the real server with both protocols reporting |

## 3. Complete identifier support

| Item | Status |
| --- | --- |
| One rule for what an identifier is, shared by API, ingest and the dashboard (`@awcit/core`) | tested (6 unit tests: IMEI, serial, empty, spaces, leading `-`, 65 chars, inference) |
| Text identifiers accepted end to end | tested: a device registered as `SN-000123` receives a forwarded position |
| Leading zeros preserved, `000123` ≠ `123` | tested: two devices, each looked up and each receiving only its own record; unit test pins that `Number('000123')` is not the key |
| API validation no longer assumes 15 digits | tested: `SN-000900` → 201, `not a valid id` → 400, unknown protocol → 400 |
| Registration form sends the protocol it was given | tested in a real browser: the dialog now offers the protocols from the registry and posts the chosen one; Teltonika lands as `direct`, GT06 as `gateway`. Before this the form sent no protocol at all, so every device was registered as Teltonika |
| Registration form, leading zeros and text identifiers | tested in a browser: `000123` keeps its zeros; `SN-000456` is stored as typed. Both protocols name devices by IMEI, so the uniqueness key is the digits of the value: `XX000456` collides with `SN-000456` and is refused |
| Registration form, duplicate and unsupported protocol | tested in a browser: the same identifier twice shows the error and creates nothing; an unsupported protocol answers 400 and creates nothing |
| Registration form, edit keeps the identity, and the values survive a refresh | tested in a browser: changing the model and the vehicle leaves `imei`, `protocol`, `route` and the Traccar binding as they were, and the row still shows both after a reload |
| `PATCH /devices/:id` cannot change identity, protocol, route or the Traccar binding | tested: `devices-identity.e2e.test.ts`, 6 tests. The update DTO declares model, enabled and vehicle only, and the global pipe strips the rest even when the body carries `imei`, `protocol`, `route`, `traccarDeviceId` or `traccarUniqueId` |
| Every identifier a device answers to is looked up, retired ones excluded | tested: lookup by `device_identifiers`, case-insensitive on the normalized key |
| Collisions between two devices | tested: unique index on `(type, normalized)` where not retired; unique on `traccar_device_id`; unique on `traccar_unique_id` (migration 0032). A conflicting pairing is refused with `traccar-conflict`, never overwritten |
| Historical record identity preserved when an identifier is corrected | **not implemented, deferred to a separate pull request**: `DeviceIdentifier.retiredAt` exists in the schema and nothing writes it; `DevicesService.update` changes the device row only, and there is no endpoint that corrects an identifier. The rows a device produced are keyed by `device_id`, so they would survive a correction, but no path performs one |
| Resend after a correction | **not implemented, deferred with the row above**: follows from the row above, since there is no correction to resend after |

## 4. Strict bidirectional routing

| Item | Status |
| --- | --- |
| Forward path refuses a `direct` device | tested (with `ROUTE_ENFORCEMENT=1`): 200 with `rejected: 1`, no position written |
| Direct listener refuses a `gateway` device | tested: login answered with a refusal and the socket closed |
| Each side accepts its own | tested: gateway record stored on the forward path; direct login acknowledged on 5027 |
| With enforcement off, a mismatch is stored and counted | tested: the flag is the dry-run/activation boundary, not a silent default |
| Teltonika stays on 5027, GT06 on 5023, no IP/port change | implemented: nothing in the branch opens, closes or moves a listener; the registry records the ports as facts |
| No automatic enabling of protocols or ports | implemented: `TcpListener` still binds only the adapters `buildAdapterPorts` returns |
| Linker never registers a `direct` device in Traccar | tested: a direct device with no Traccar id yields `unlinked 0`, is not in `attemptedIds`, and keeps `traccar_device_id` NULL |
| Traccar pre-registration before activation, with retry | implemented (existing linker, now gateway-only and behind `LINKING_ENABLED`); **not tested** against a real Traccar |
| deviceId / uniqueId match verification | tested at the record level: a device paired with one Traccar identifier that reports under another is refused with `identifier-mismatch` and the pairing is left as evidence |

## 5. Late positions, cursor and receipts

| Item | Status |
| --- | --- |
| Cursor on `(serverTime, positionId)` in UTC | tested: two rows in one millisecond are ordered by id and the cursor lands on the higher one |
| Overlap re-read that skips what the cursor already covered | tested: second pass reports `alreadyRead 2`, `stored 0` |
| A row committed late with an earlier `serverTime` | tested: the periodic pass misses it, the receipt sweep recovers it and its receipt is written |
| Receipt for every stored or confirmed position | tested: written in the same transaction as the row (existing `position-receipts` suite, still green) |
| No receipt for position id 0 | tested: a position with id 0 in the sweep window creates no receipt and is not counted missing |
| No deletion without a receipt | not applicable in our code: nothing deletes from Traccar. Traccar's own retention is its setting and was not changed. Our retention (`drop_expired_positions`) deletes only our rows, by age plus the late-arrival grace |
| Alarm separates recently-expected from genuinely late | tested: `recent` vs `late` counted separately; a late row logs a warning |
| Ten days late: forward ok, then replay | tested (`late-ten-days.e2e`): 20 stored by the forward path, replay stores 0, finds 20 duplicates, and writes 20 receipts |
| Ten days late: forward failed, then replay | tested: 20 recovered from Traccar, 20 receipts |
| Ten days late: recovery interrupted, then resumed | tested: the read dies after 5 records, the next run resumes from the device's checkpoint, 20 rows in total, 0 duplicates |
| Ten days late: simultaneous arrival and resend | tested: both paths at once, 20 rows, 20 receipts |

## 6. Feature flags and acceptance

| Item | Status |
| --- | --- |
| Gradual migration, each stage separately disableable | implemented: `ROUTE_ENFORCEMENT`, `LINKING_ENABLED`, `REPLAY_ENABLED`, `REPLAY_SWEEP_ENABLED` |
| Closing a flag must not restart linking or replay on direct devices | tested for linking (direct devices are never in the work list); replay's work list is gateway-only by the same filter |
| Both Traccar-facing jobs off unless asked | implemented: `REPLAY_ENABLED` and `LINKING_ENABLED` must be `1`. This is a behaviour change: the old code enabled replay whenever a token was present |
| Test on PostgreSQL 16 | tested: PostgreSQL 16.9, migrations through 0033, ingest 177 tests in 21 suites and api 77 in 9 suites |
| Teltonika on our own listener and GT06 through Traccar, at the same time | tested on this branch, in the required shape: Teltonika 14 sent to the direct listener, 14 acked, 14 stored, **0 in Traccar**; GT06 15 sent to Traccar 6.18.1, 15 acked (p50 3 ms), 15 in Traccar, 15 stored |
| Both protocols through one real Traccar | tested earlier the same way, but that run put the Teltonika device inside Traccar too, which is not the architecture; the row above is the one that counts |

## 7. Duplicate fixes, receipts and retention

Measured in the isolated environment against a real Traccar 6.18.1 on PostgreSQL 16.9: the branch's
own replay command (`apps/ingest/dist/forward/replay-backfill.js`) read Traccar's HTTP API, and the
branch's own retention script (`scripts/db/traccar-retention.mjs`) decided what may be deleted.

| Item | Status |
| --- | --- |
| A fix Traccar stored twice is one record | tested: 27 positions over 26 identities -> read 27, stored 26, duplicate 1, rejected 0, unaccounted 0. Pinned by `receipts-duplicate-pair.test.ts` |
| Every position read is proven, resends included | tested: 27 distinct receipts for 27 positions, two of them describing the same fix |
| A second pass adds no record and no receipt | tested: pass 2 read 0, stored 0, duplicate 0; the receipt count stayed 27 |
| Retention deletes on each receipt on its own | tested: the 27 receipted positions were deleted, 0 held without a receipt, and the 26 records stayed |
| 164 Traccar positions over 104 records | tested: read 164, stored 104, duplicate 60, rejected 0, unaccounted 0, receipts 164 over 164 distinct position ids. Pinned by `receipts-vs-records.test.ts` |
| Retention after that run | tested: 164 deleted, 0 held without a receipt; the 104 records stayed, so ours is the only copy left |
| Nothing without a receipt is ever deleted | tested: the positions that had no receipt were left in place while the receipted ones were removed |

## Numbers from this session

- `npm test -w @awcit/core`: 46 passed, 6 suites.
- `npm test -w @awcit/ingest`: 192 passed, 24 suites (including the two new receipt suites).
- `npm test -w @awcit/api`: 87 passed, 11 suites (including `devices-identity` and `write-origin`).
- `npm run test:e2e` (Playwright, real Chrome): 8 passed, from the dialog to the database.
- `npm test -w @awcit/api`: 77 passed, 9 suites.
- `npm test -w @awcit/web`: 60 passed, 8 suites.
- `node scripts/check-architecture.mjs`: 250 source files, no violation.
- `node scripts/check-scripts.mjs`: 36 scripts parse.
- Node 24.9.0 is required by `engines`; the sandbox default (22) cannot load the Nest ESM packages under jest.

## Activation, in the order it has to happen

1. Run `scripts/db/sync-protocols.mjs` (dry, then `--apply`) and read the drift it reports.
2. Run `scripts/db/classify-device-routes.mjs` with `--traccar-db` (dry run) and read the verdicts and
   `proposedCorrections`.
3. Only then `--apply`, and only then `ROUTE_ENFORCEMENT=1`.
4. `LINKING_ENABLED=1` and `REPLAY_ENABLED=1` are separate decisions, each reversible on its own.

### Credentials the linker needs, and where they live

`TRACCAR_TOKEN` and `TRACCAR_DB_URL` go in `/opt/awcit-gps/.env.ingest`, not `.env`. That file is read
by the `ingest` service only (`env_file: [.env, .env.ingest]` in `docker-compose.yml`), so the api and
the web never receive the Traccar credentials and `docker inspect` on those containers cannot show
them. The file must exist before a deploy runs, even if it is empty, or compose refuses to start the
service.

- `TRACCAR_TOKEN`: a token for a dedicated Traccar account (`ingest@<domain>`), minted with
  `POST /api/session/token` with an explicit expiry. Not `web.serviceAccountToken`, which the Traccar
  documentation describes as a virtual administrator.
- `TRACCAR_DB_URL`: a Postgres role on Traccar's own database with `CONNECT`, `USAGE` on `public` and
  `SELECT` on `tc_devices` only, and `default_transaction_read_only = on`. The linker reads
  `SELECT id, uniqueid FROM tc_devices` and nothing else.
- `TRACCAR_DEVICE_LIMIT`: the device allowance set on that Traccar account, so the client can tell an
  exhausted allowance from a missing permission (Traccar reports both as "write access denied").
- `TRACCAR_URL`: `http://traccar:8082`. Traccar's API listens on 8082 inside the compose network and
  is not published on the host (the only published Traccar port is 5023). The code's default,
  `127.0.0.1:8082`, is the ingest container itself, so this has to be set here or every call fails to
  connect.

Without `TRACCAR_DB_URL` the linker does nothing: a table it cannot read is not a table with no rows,
and creating on that reading writes devices into Traccar on a guess. The run reports
`directoryUnavailable`, creates nothing, and retries on the next tick.

### The account's device allowance

Traccar denies a non-admin's device creation when the account's `deviceLimit` is 0 - it means "no
allowance", not "unlimited" (`PermissionsService.checkEdit`). The ingest account is set to 100, which
is also a ceiling: the linker can create at most 100 devices for it, and the 101st fails with
`device-limit` rather than silently. Before the gateway fleet approaches that number, raise the
allowance on the account (Traccar UI, or `PUT /api/users/<id>` with `deviceLimit`) and set
`TRACCAR_DEVICE_LIMIT` to the same number, in the same change, so the classification stays accurate.


## Measured after this document was first written

- PostgreSQL 16.9 is real now (the earlier local runs were on the sandbox's embedded PostgreSQL 19,
  which this file previously and wrongly called 16): ingest 177 tests in 21 suites, api 77 in 9.
- The isolated environment exists and is documented in `docs/ISOLATED-ENVIRONMENT.md`: PostgreSQL 16.9,
  Traccar 6.18.1 from the official release, the server's own Traccar settings, the branch's ingest on
  15027/15038.
- GT06 through that real Traccar, end to end: 4 sent, 4 acked (p50 5 ms), 4 in Traccar, 4 in our
  database at the coordinates sent.
- The deployed version's baseline, both protocols at once for about ten minutes: 31, 11, 19, 15, 19
  and 9 Teltonika records and 40, 10, 60, 19, 20 and 10 GT06 records, all acknowledged; ACK p50
  171-342 ms; every record the simulator put on the wire present in the database, none lost, none
  duplicated; no row of one device under the other; trips and alerts without a duplicate pair.
- Two simulator bugs were found and fixed (a BCD login identifier and two inverted hemisphere bits),
  and five regression tests now pin them, including positions in all four quadrants.
- The 104 GT06 rows written while the simulator was wrong were removed with his approval: 104 rows
  backed up to a CSV first, deleted in one transaction, positions 340 -> 236, the other device and
  the trips and alerts untouched. Traccar still holds its own copy of those rows; a replay would
  re-import them, and replay is off.

- Teltonika while Traccar is fully stopped: proven on the isolated environment. Nothing listening on
  Traccar's ports, replay and linking off, 6 records sent on the direct listener, 6 acknowledged, 6
  rows stored with 6 distinct fingerprints.
- Each flag on its own: `flags.test.ts`, 7 tests, all passing.

- Duplicate fixes and receipts against the real Traccar: 27 positions -> 26 records -> 27 receipts;
  164 positions -> 104 records -> 164 receipts; retention then deleted exactly the receipted positions
  and held nothing else (section 7).

The one row that needs the live server is the GT06 device reporting through both paths after the
migration. That is a **post-deployment verification**, not a branch acceptance test: it is measured
after the branch is deployed, on the server, with the owner's word.

Still not run, and therefore still not claimed: nothing on this list. What was on it is measured in
section 8.

## 8. Linking against a real Traccar

Measured on the isolated environment's Traccar 6.18.1 with the branch's own linker (the `linkAll`
pass in `replay-backfill.js`, `LINKING_ENABLED=1`, the device mapping read from Traccar's own
table).

| Item | Status |
| --- | --- |
| Pre-registration with Traccar unreachable | tested: with Traccar stopped, attempted 1, linked 0, failed 1; the device kept `traccar_device_id` NULL, `link_attempted_at` was set, and the run exited cleanly |
| ... and once Traccar is back | tested: the same device linked on the next run (created 1, Traccar id 36) and exactly one Traccar device exists for that IMEI |
| Nothing to do is left alone | tested: a second run after linking reports queue 0, created 0, linked 0; still exactly one Traccar device per IMEI |
| Two registrations of one device at the same time | tested: two linker runs in parallel -> one created it, the other found it in Traccar's table (`foundInDirectory` 1, `created` 0); exactly one Traccar device (id 37), one id stored |
| Two conflicting identifiers | tested: a forwarded record claiming Traccar id 4 for a device paired with 5 was refused (`rejected` 1, `stored` 0, logged as "Traccar id 4 or the identifier is already paired with another device"); the same record under its own id 5 was stored |

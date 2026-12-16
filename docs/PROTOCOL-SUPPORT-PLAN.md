# Supporting every Traccar protocol and device model in AWCIT GPS

**Status: plan only.** Branch `docs/traccar-protocol-plan`. No code, no merge, no deploy, no server
change. Port 5027 and port 5023 are untouched by everything written here.

Written 2026-12-16 against `main` at `015fd9e` (PR #99) and Traccar tag `v6.18.1`.

The goal this plan serves: a customer brings any tracker Traccar can decode, and it works in AWCIT
GPS without a code change, without moving the two ports we already promised, and without a window in
which the live site stops answering.

---

## 1. Where we are today

Every fact below was read from this repository, not from memory.

| Piece | State | Where |
| --- | --- | --- |
| Our own device socket | Teltonika Codec 8 / 8E, one listener on **TCP 5027** (the port the client has) | `apps/ingest/src/adapters/teltonika/`, `apps/ingest/src/tcp/tcp-listener.service.ts` |
| Traccar | Pinned official image `traccar/traccar:6.18.1`, unmodified, decodes and forwards; **only 5023 is published** (GT06) | `deploy/traccar/docker-compose.traccar.yml` |
| Forward path | Traccar POSTs one JSON position per record to `ingest:5030/ingest/forward`, shared secret, resolved by identifier, written through the same pipeline as the socket | `apps/ingest/src/forward/forward-ingest.service.ts`, `traccar-payload.ts` |
| Recovery | replay (5 min), backfill, repair, receipts, Traccar retention 7 days | `apps/ingest/src/forward/replay.service.ts`, `scripts/db/traccar-retention.mjs` |
| Identity | `positions` key is (device, ts, fingerprint); Traccar position id is a second key on the replay path | migration `0025`, `packages/core/src/position-identity.ts` |
| Route | every device is `direct` or `gateway`, enforced by `ROUTE_ENFORCEMENT=1`, never inferred from the port | `apps/ingest/src/forward/routing.ts`, `scripts/db/classify-device-routes.mjs` |
| Registry | **2 protocols**: `teltonika` (direct, 5027), `gt06` (gateway, 5023) | `packages/protocols/src/registry.ts` |
| Catalog tables | `device_protocols` and `device_models`, a projection of the registry written by a sync script with drift detection | migration `0031`, `scripts/db/sync-protocols.mjs` |
| Traccar side | device allowance on the ingest account is **100**; the linker pre-registers gateway devices before they report | `docs/PROTOCOL-ROUTING-ACCEPTANCE.md` |
| Device activation | 69 brand/model seeds, **61 of them with `protocolFamily: "unknown"` and `supported: false`**; SMS templates for Teltonika | `feat/gps-activation` (PR #84, unmerged, "do not merge until tested") |
| Commands | **No command channel exists.** Traccar is not asked to send anything, our socket has no write path for commands, and no SMS gateway is chosen | (absence confirmed across `apps/`, `packages/`) |

So "support all Traccar protocols" today means: two protocols are wired, and the other 267 have no
registry entry, no port, no UI presence and no attribute mapping.

---

## 2. What Traccar 6.18.1 actually covers

Measured from the `v6.18.1` source tree (`org/traccar/config/ProtocolConfig.java` and each
`org/traccar/protocol/*Protocol.java`). The full table is in
`docs/protocols/traccar-6.18.1-protocols.tsv` (269 rows, one per protocol).

| Measure | Count |
| --- | --- |
| Protocols registered | **269** |
| With a default port (what a device can connect to) | 268 |
| Outbound-only (we connect to the vendor cloud; `orbcomm`, port 0) | 1 |
| TCP server | 246 |
| UDP server | 58 (of which **22 are UDP-only**) |
| HTTP-based (the "port" is a web endpoint, not a raw device socket) | **23** |
| Support data commands (a command written into the live socket) | **57** |
| Support text commands (SMS, needs an SMS provider configured in Traccar) | **3** (`totem`, `wondex`, `granit`), and all three also take data commands |
| Support no command at all | 212 |

Four consequences that shape the plan:

1. **Decoding is a solved problem. Normalising is not.** Traccar turns 269 wire formats into one
   position object, but the *attributes* inside it differ by family. Our mapper reads Teltonika's
   `io113` for battery percentage and never reads Traccar's own standard `batteryLevel` key, so a
   Concox, Ruptela or Suntech device would arrive with no battery percentage, no odometer and no fuel
   level. That is a defect in `traccar-payload.ts` today, not a future nicety.
2. **A protocol id is not a brand.** Traccar's `gl200` decodes the Queclink GL200/GV300/GV50/GV500
   family (the model map is inside `Gl200TextProtocolDecoder`), Coban devices speak `tk103`, and
   Concox devices speak `gt06`. Any model list we publish has to be built by a person, per family,
   from the decoder source and the device in hand.
3. **Ports are per protocol, and the table lives in Traccar's database.** A fresh Traccar 6 opens
   every protocol's port (5001 to 5269); ours is initialised to GT06 on 5023 with everything else
   `DISABLED` by `deploy/traccar/init-protocols.mjs`. There is no way to make 269 protocols reachable
   on one port, and no such feature in Traccar.
4. **Commands are the exception, not the rule.** 57 of 269 can take a command at all, 3 of those only
   by SMS, and every one of them needs the device online (or an SMS provider and the SIM number).

---

## 3. Classification: direct, gateway, or not servable as it stands

The rule we already live by: **one device, one decoder.** A device is `direct` (our socket decodes it)
or `gateway` (Traccar decodes it). The registry holds the default per protocol, the device row holds
the fact, and `ROUTE_ENFORCEMENT` refuses a record that arrives on the wrong side.

### 3.1 The criterion for `direct`

Writing our own decoder for a family is only worth it when one of these is true:

- the port is promised and cannot change (**5027**, Teltonika);
- we need the TCP acknowledgement to be under our control (the device only resends when we do not
  ack, so a decoder we own is the only way to make a device retransmit);
- we need a command over the live socket and Traccar cannot give us the channel we need;
- Traccar's decode provably loses something the client is paying for.

None of these is true for the other 268 protocols today. `direct` therefore stays at Teltonika, and
everything else is `gateway`. The registry keeps the ability to flip a family later (a port change on
the device plus a registry entry), which is the whole reason the route is stored per device.

### 3.2 Tiers

| Tier | What it means | Protocols |
| --- | --- | --- |
| T0 direct | decoded by our ingest, listener 5027 | `teltonika` |
| T1 live gateway | enabled in Traccar, port published, tested end to end | `gt06` (5023) |
| T2 ready | registry entry written, models known, port assigned but **not published**; switched on for a customer in minutes | the 34 families in Appendix B that map to a Traccar protocol by name or by decoder evidence |
| T3 identify | brand is known (Appendix B) but no protocol is proven; needs a device or a sample capture to identify | 18 brands in Appendix B, plus the long tail |
| T4 long tail | the remaining Traccar protocols; registry entry generated from the pinned table, disabled until someone asks | the rest of the 269 |
| T5 not servable as it stands | `orbcomm` (we would have to connect out to a vendor cloud with vendor credentials), the 23 HTTP-based protocols (they need a published web endpoint and a decision about exposing it), and UDP-only families (they need a published UDP port and have no delivery guarantee) | 46 protocols |

### 3.3 Four states, and no shortcut between them

The tiers say how much work a family needs. They do not say whether it works, and the two must not be
confused. Every protocol carries one of four states, and only a person moves it:

| State | Meaning |
| --- | --- |
| `catalogued` | Traccar decodes it. Nothing else: no port, no identity rule, no device can be registered against it. |
| `enabled` | Switched on and registrable. Still no proof it works. |
| `tested` | Our tests or the simulator drive it end to end. |
| `verified` | A real device of that protocol has reported to the live system. |

Today: 267 catalogued, `gt06` tested, `teltonika` verified. The state lives in
`packages/protocols/src/overlay.ts` and the API refuses to register a device against anything below
`enabled`. Phase 0 implements this (`docs/PROTOCOL-CATALOG.md`).

T4 is the important one for the promise "all protocols": the catalog is complete from day one, and
"support" means *the registry knows it, the port policy is defined, and switching it on is a
configuration change with a test*, not a development project.

---

## 4. Target architecture

```
tracker --TCP 5027--> apps/ingest (teltonika adapter, ours) ---------+
                                                                     |
tracker --TCP 5023--> traccar (gt06, live today)                     |
tracker --TCP 5xxx--> traccar (T2 family, published on demand)       +--> PostgreSQL
                          |  forward JSON (one position per record)  |    (positions, trips,
                          v                                          |     alerts, receipts)
                   apps/ingest /ingest/forward ----------------------+
                          ^
                          |  replay (5 min), backfill, repair
                          +---------------- traccar (own database, 7 day buffer)
```

### 4.1 The invariants

1. **5027 never changes.** It stays our Teltonika listener on the same address, published by the
   `ingest` container. Traccar's own `teltonika` row stays `DISABLED`, so nothing can take those
   devices away from it.
2. **5023 never changes.** GT06 keeps its port and its route. Adding a family never edits an existing
   family's row.
3. **One decoder per device.** The registry decides the default route; the device row records the
   fact; `ROUTE_ENFORCEMENT` stays the switch that turns a mismatch from a log line into a refusal.
4. **Traccar is a buffer, our database is the truth.** Unchanged from `docs/DEVICE-LAYER.md`. A new
   family inherits replay, receipts and retention without new code.
5. **Nothing is enabled by accident.** A protocol is reachable only when its registry entry is
   enabled *and* its port is published *and* its Traccar row is not `DISABLED`. Three switches, one
   place that states the truth (the registry), and a drift check that compares them.

### 4.2 Port policy

Traccar 6 has no shared-port mode, so "one port for everything" is not available. What we can do is
keep the port allocation predictable and small.

| Port | Owner | Rule |
| --- | --- | --- |
| 5027 | our ingest | Teltonika. Never published by Traccar, never reassigned. |
| 5023 | Traccar | GT06. Promised to the client. Never reassigned. |
| the protocol's own Traccar default (5001 to 5269) | Traccar | A T2 family keeps its own default port, published on the host **only when the family is switched on**. A customer is told one number, and it is the number in Traccar's own documentation. |
| a number chosen by hand | Traccar | Only when the inventory shows a conflict: it must be free in the catalog, free on the host, and recorded in the registry. There is no reserved block: 5100 to 5119 are all real protocol defaults in 6.18.1, so reserving them would collide with the catalog it was meant to protect. |

Rules the registry enforces (it already rejects a port claimed by two protocols):

- a port is published only while its protocol is enabled, so the exposed surface equals the families
  actually sold, not 269;
- the port number is a property of the registry entry, and the Traccar row must match it; the drift
  check reports a mismatch instead of trusting either side;
- UDP-only families get their port with `/udp` in the compose file, and are listed as such, because a
  published TCP port on a UDP-only family is a device that never connects and a support call that
  makes no sense.

**Rejected alternative: a single multiplexer port.** A front-end that sniffs the first bytes and
proxies to the right Traccar port would give us one number to hand out, but it means writing a
protocol classifier for 269 families, where a wrong guess is a silent "device never connects", and
Traccar itself has no such mode. If a customer ever cannot be given a port number, this is the option
to revisit, with the classifier built from captured first frames per family, never from a guess.

**Rejected alternative: move Teltonika into Traccar.** It would free us from owning a decoder, but it
changes the port the client was promised, moves live devices to a path we did not test with them, and
gives up the acknowledgement control that makes a Teltonika resend. No.

### 4.3 Registry and catalog

`packages/protocols/src/registry.ts` becomes the full catalog, generated from the pinned TSV plus a
hand-written layer for the facts Traccar does not hold:

| Field | Source |
| --- | --- |
| `id`, `name`, default port, TCP/UDP/HTTP, command capability | the pinned TSV (`docs/protocols/traccar-6.18.1-protocols.tsv`) |
| `decoder`, `route`, `tier`, `enabled` | hand-written per protocol (T0 to T5) |
| `manufacturer`, `models` | hand-written per family, from the decoder source and the device in hand |
| `identifierType`, `normalize` | hand-written; most families use IMEI, some a serial, none is inferred |

The database tables stay a projection: `scripts/db/sync-protocols.mjs` writes them and reports drift.
The API exposes only enabled protocols to the device dialog, so a customer sees two choices today and
a third the day it is switched on, never 269.

### 4.4 Normalisation (the part that decides whether a new family looks right on the map)

Traccar standardises the *names* of the useful attributes (`Position.KEY_*`): `ignition`, `motion`,
`power` (volts), `battery` (volts), `batteryLevel` (percent), `rssi`, `sat`, `odometer` (metres),
`fuel`, `fuelLevel` (percent), `driverUniqueId`, `vin`, `hours`. Our core contract keeps
`externalVoltageMv`, `batteryVoltageMv`, `batteryLevelPct`, `gsmSignal`, `ignition`, `movement`.

The mapping therefore becomes a table, not a set of `if`s:

| Traccar key | Our attribute | Note |
| --- | --- | --- |
| `ignition` | `ignition` | drives the idle/moving state machine |
| `motion` | `movement` | |
| `power` | `externalVoltageMv` | volts to millivolts |
| `battery` | `batteryVoltageMv` | |
| `batteryLevel` | `batteryLevelPct` | **the standard key we do not read today** |
| `io113` | `batteryLevelPct` | Teltonika only, kept as a fallback, not as the rule |
| `rssi` | `gsmSignal` | |
| `odometer` | `odometerM` | new attribute, needed by maintenance |
| `fuelLevel`, `fuel` | `fuelLevelPct`, `fuelLitres` | new attributes |
| anything else | stored under `raw.<key>` | so a family we onboard later can be mapped from data we already hold |

Two rules keep this honest: the fingerprint must hash only the attributes both paths agree on (it
already does, `positionFingerprintV2`), and an attribute we do not recognise is kept, not dropped,
because dropping it is how a family silently shows the wrong battery for a month.

---

## 5. Commands

### 5.1 What Traccar gives us (6.18.1, read from source)

| Fact | Detail |
| --- | --- |
| Send | `POST /api/commands/send` with `{deviceId, type, attributes}`, or `?groupId=` for a group. `textChannel: true` selects SMS. |
| Supported types per device | `GET /api/commands/types?deviceId=&textChannel=` returns exactly what that protocol supports, from the protocol's own `getSupportedDataCommands()` / `getSupportedTextCommands()`. No matrix of ours to maintain, and no way for our UI to offer a type the device cannot take. |
| Live vs queued | If the device has a live session that supports commands, the command goes into the socket. If not, and `noQueue` is not set, it is stored in `tc_queued_commands` and sent on the device's next connection. |
| SMS | Needs `sms.http.url` (or the AWS keys) plus `device.phone`; without a configured SMS manager a text command throws `SMS not configured`. |
| Protocol coverage | 57 of 269 protocols take a data command; 3 take text commands; 212 take none. |
| No guarantee | A queued command can wait forever if the device never reconnects; a live command can be written into a socket that dies before the device acts. There is no end-to-end acknowledgement in the general case. |

### 5.2 Our layer (what we build, and why it is not just a proxy)

A command is a physical action on a vehicle. It gets its own table, its own permissions and its own
audit trail, and the UI never talks to Traccar.

| Piece | Behaviour |
| --- | --- |
| `device_commands` table | id, device, vehicle, type, payload, channel (data/text), state (`requested`, `sent`, `queued`, `failed`, `expired`), requested by, requested at, Traccar id, error, result |
| Permission | the caller must hold `vehicle_access` on the vehicle the device is on. A share link (viewer) can never command. Revocation is checked at send time, not at page load. |
| Dangerous types | `engineStop`, `engineResume`, `powerOff`, `factoryReset`, `outputControl`, `firmwareUpdate` need an explicit confirmation naming the vehicle and the effect, and are refused while the vehicle is moving above a configurable speed unless the operator confirms that too. |
| Rate limits | per device (e.g. 1 command per 30 s), per user, per hour; a queued command is not re-sent on every page refresh |
| Result | the UI shows what Traccar answered (sent, queued, refused with the protocol's own reason), never an optimistic "done" |
| Audit | every request, every refusal, every send, kept with the operator's identity, immutable |
| Offline | a device with no session shows "queued, will be sent when the device reconnects", and the queue expires after a stated window instead of firing a week later |

### 5.3 Per family

| Family | Channel | Constraints |
| --- | --- | --- |
| `gt06` (Concox, live) | data command, live socket | engine stop/resume, custom; the device must be connected |
| `teltonika` (direct, 5027) | **ours to implement** (Codec 12/13), or SMS | Traccar never sees these devices, so its command API cannot reach them. Codec 12 writes into our own session; a device that is offline needs SMS, which needs a gateway and the SIM number |
| the 57 data-command protocols | Traccar data command | availability depends on the device being connected; queued otherwise |
| `totem`, `wondex`, `granit` | data command, and additionally Traccar text command | the SMS path needs a provider and the device's phone number; the data path does not |
| everything else | none | the UI must say "this device does not support commands", not offer a button that fails |

The SMS gateway is still an open decision from 2026-12-10 (no provider chosen). The plan does not
depend on it: the data channel works without it, and SMS is a fallback for offline devices.

---

## 6. Phases

Each phase is its own branch, its own PR, green CI, and its own rollback. Nothing merges or deploys
without the owner's word. Phase 0 changes nothing a device can see; phase 1 changes only which
attribute a gateway device's card reads, and is checked against the live GT06 device before merge.

### Phase 0: catalog and registry (no runtime change)

Delivered: the pinned TSV, the generated registry entries for all 269 protocols (T1 to T5, only the
two current ones enabled), `enabled`/`tier` on `device_protocols`, `/protocols` filtered to enabled,
sync script + drift check covering the new fields.

Tested: `sync-protocols.mjs --apply` twice gives 0 drift and 0 writes the second time; a hand-edited
row is reported as drift; `validateRegistry` passes for 269 entries with no duplicate port;
`/protocols` returns 2 entries; a device can still be created as teltonika and as gt06.

Rollback: revert the branch, run the sync with `--prune`. No device behaviour changed.

### Phase 1: normalisation (fixes today's defect)

Delivered: the attribute map of section 4.4, `batteryLevel` read as the standard key with `io113` as
the Teltonika fallback, `odometer`/`fuel` attributes, unknown keys kept under `raw.`, and the source
protocol name recorded on the record.

Tested: unit tests over captured Traccar JSON from at least three families (Teltonika through
Traccar, GT06, one T2 family), including a record with no `batteryLevel` and one with an unknown
attribute; fingerprint stability (the same record through the socket and through the forward path is
one row); a replay of an old record adds nothing.

Rollback: revert the branch. No migration.

### Phase 2: one new family, end to end (the pilot that proves the pattern)

Delivered: a T2 family switched on in a real deployment: registry entry enabled, port published in
`deploy/traccar/docker-compose.traccar.yml`, Traccar row enabled, device registered, linked, reporting.

Tested: a device (or the simulator with that family's frames) connects, positions land, the map shows
it, a trip and an alert fire once, a duplicate resend stores nothing, replay recovers a deliberately
dropped forward, and the GT06 device on 5023 plus the Teltonika device on 5027 are unaffected before
and after.

Rollback: disable the Traccar row (no deploy), remove the port mapping, revert the registry entry.
Devices of that family simply stop, nothing else moves.

### Phase 3: the catalog in the dashboard

Delivered: the device dialog offers enabled protocols and, for each, its models; the devices page
shows protocol and route per device; an admin can see the disabled catalog and what switching a
family on would need.

Tested: Playwright on the dialog (leading zeros, duplicate, unsupported protocol, edit keeps
identity), RTL and narrow screens, and the API contract that a device's route still comes from the
registry and never from the form.

Rollback: revert; the API keeps answering the old shape.

### Phase 4: commands for gateway devices

Delivered: `device_commands` + migration, the API module, the Traccar command client, the UI on the
vehicle page, the confirmation flow for dangerous types, the audit trail.

Tested: permission matrix (admin, operator, viewer, share link, revoked access), a live send, a
queued send to an offline device delivered on reconnect, a protocol that supports nothing showing no
options, Traccar unreachable producing a recorded failure and never a silent success, and the rate
limit.

Rollback: `COMMANDS_ENABLED=0` turns the module off; the table stays, empty of effect.

### Phase 5: commands for direct devices, and the SMS channel

Delivered: a command channel inside our own Teltonika session (Codec 12 out, Codec 13/14 in, with a
timeout), and SMS as a fallback once a gateway is chosen.

Tested: a command written to a live session is acknowledged or times out and says which; a device that
is offline gets the SMS path only if a phone number and a gateway are configured; the command never
blocks the position pipeline.

Rollback: the socket write path is behind its own flag.

### Phase 6: hardening and scale

Delivered: Traccar device allowance raised past 100 with `TRACCAR_DEVICE_LIMIT` updated in the same
change, per-protocol connection caps, memory sizing revisited (the host has 2571 MB available and no
swap), a dashboard or alert on forward/replay counters (received, stored, duplicate, rejected by
reason, replay lag per device), and a firewall review of every published port.

Tested: a load run of several families at once against a disposable database, plus the existing
`scripts/loadtest` comparison by record identity.

---

## 7. Risks, rollback and the live client

The client is using the system. The bar is: no 502, no white screen, no lost positions, and a rollback
that does not need a schema reversal.

| Risk | Impact | Mitigation | Trigger to roll back |
| --- | --- | --- | --- |
| Publishing a new Traccar port recreates the Traccar container | every GT06 device on 5023 drops its socket for a few seconds | do it in a quiet window and verify the GT06 device after. A device that reconnects and resends loses nothing; a position sent while Traccar was down never reaches Traccar at all, so replay cannot recover it, because replay reads what Traccar stored. What replay does cover is a failure between Traccar and us, which is a different outage. | GT06 device does not report within 15 minutes |
| Registry expansion changes a default route | a device registered with the wrong protocol would be refused by route enforcement | route always from the registry, `ROUTE_ENFORCEMENT` stays off until the classifier has run, and a new protocol is `gateway` by construction | any `wrong-route` rejection in the ingest log |
| An old build meets a device row with a new protocol id | `POST /devices` refuses an unknown protocol, so creating or editing such a device fails after a rollback (reading still works) | registry entries are additive only, and a rollback release is chosen that already knows the protocols it will see | a device edit returning 400 after a rollback |
| Attribute mapping is wrong for a family | battery, ignition or odometer shows a wrong value, silently | fixtures per family, `raw.` kept, and a before/after comparison of one real device per family | a vehicle card that disagrees with the device's own app |
| Device allowance (100) is reached | the linker cannot register new devices, new families stop arriving | raise the allowance and `TRACCAR_DEVICE_LIMIT` together, and alert when the queue grows | `device-limit` failures in the linker log |
| Memory on the VPS | Traccar or the ingest is OOM-killed, taking both paths down | per-protocol caps, Traccar heap already bounded at 384 MB, alert on container restarts, one family at a time | a restart loop |
| Every published port is attack surface | unauthorised writes, port scanning | `database.registerUnknown=false` (Traccar refuses unknown devices), our own IMEI-only auth unchanged, firewall allowlist per family, and the existing audit item on 5027 still open | unexpected device registrations |
| Commands act on a moving vehicle | injury, or a vehicle stopped on a highway | explicit confirmation, speed guard, audit, rate limit, and no command from a share link | any command sent without an audit row |
| A deploy restarts the ingest container | all 5027 sockets drop briefly (this is true today, step 6 of `deploy/deploy.sh`) | blue/green covers api and web; ingest restart is a reconnect, and Teltonika resends because we only ack after the write | a device that does not come back within its own send interval |
| Rollback needs a schema change | a migration that cannot be undone | every phase's migration is additive (new tables, nullable columns); no destructive migration in this plan | a migration that drops or rewrites a column |

Two things this plan deliberately does not do: it does not touch the two promised ports, and it does
not move a device between decoders without a port change on the device itself.

---

## 8. Files and modules that change

No code is written yet. This is the list a reviewer should expect.

| Path | Change |
| --- | --- |
| `packages/protocols/src/registry.ts` | full catalog: generated entries for 269 protocols plus the hand-written facts (tier, enabled, models, identifier rule); `validateRegistry` extended (tier, enabled, port policy) |
| `packages/protocols/src/index.ts` | export the new types and helpers |
| `docs/protocols/traccar-6.18.1-protocols.tsv` | **new**: the pinned table (this branch) |
| `scripts/db/import-traccar-catalog.mjs` | **new**: reads the TSV, emits the generated registry block, refuses an unpinned or hand-edited table |
| `scripts/db/sync-protocols.mjs` | writes the new fields, reports drift on them, `--prune` for disabled entries |
| `packages/db/prisma/schema.prisma` | `Protocol`: `enabled`, `tier`, `transport`, `commands` (JSON); new `DeviceCommand` model; `Device`: nothing beyond what exists |
| `packages/db/prisma/migrations/00XX_protocol_catalog/` | **new** migration, additive only, with a rollback note |
| `apps/api/src/devices/protocols.controller.ts` | enabled protocols with their models and command capability |
| `apps/api/src/devices/devices.service.ts`, `devices.dto.ts` | model validation against the catalog; protocol list unchanged in shape |
| `apps/api/src/commands/` (**new**) | `commands.module.ts`, `commands.controller.ts`, `commands.service.ts`, `commands.dto.ts` |
| `apps/api/src/app.module.ts` | register the commands module behind a flag |
| `apps/ingest/src/forward/traccar-payload.ts` | the attribute map of section 4.4 |
| `apps/ingest/src/forward/traccar-client.ts` | `sendCommand`, `commandTypes`, failure classification for commands |
| `apps/ingest/src/forward/forward.config.ts` | `COMMANDS_ENABLED`, queue window, per-device rate limit |
| `apps/ingest/src/persistence/device-repo.service.ts` | lookup by Traccar device id for the command path |
| `apps/ingest/src/adapters/teltonika/` (phase 5) | `codec12.command.ts` (encode), `teltonika.session.ts` (pending command, timeout), `teltonika.adapter.ts` |
| `apps/ingest/src/tcp/connection.ts` (phase 5) | a write path for a command, never blocking the position pipeline |
| `apps/web/src/components/devices/DeviceDialog.tsx`, `DevicesPage.tsx` | protocol and model from the catalog |
| `apps/web/src/components/vehicles/` (**new** files) | the commands panel, confirmation dialog, history |
| `deploy/traccar/docker-compose.traccar.yml` | one published port per enabled family, UDP where the family is UDP-only |
| `deploy/traccar/init-protocols.mjs` | enable a list from env instead of one hard-coded protocol, keep 5023 and keep teltonika `DISABLED` |
| `docs/DEVICE-LAYER.md`, `docs/PROTOCOL-ROUTING-ACCEPTANCE.md` | the port policy, the new families, the acceptance rows |
| `docs/DEVICE-COMMANDS.md` | **new**: the command contract, permissions and audit |
| `docs/ARCHITECTURE.md` | a dated decision entry once the owner approves the approach |

---

## 9. Decisions for the owner

1. **Approve the architecture**: keep Teltonika direct on 5027, everything else through Traccar, one
   port per family published on demand. (Sections 3 and 4.)
2. **Approve the port policy**, including telling customers the family's own Traccar port number
   rather than a made-up scheme.
3. **The pilot family is decided: Queclink GL200 on 5004** (`gl200` in the catalog, TCP and UDP,
   five command types, its own default port). Phase 2 waits for a real GL200 or a trusted capture;
   phases 0 and 1 do not, and neither does the catalog work behind them.
4. **Commands**: confirm the dangerous-type list and that a command needs a named operator, not just
   a logged-in session.
5. **SMS gateway**: still open since 2026-12-10. Phase 5 needs a decision; phases 0 to 4 do not.

---

## Appendix A: how the numbers were measured

- Protocol list, default ports, TCP/UDP/HTTP transport, command capability: parsed from the `v6.18.1`
  tag of `traccar/traccar` (`org/traccar/config/ProtocolConfig.java` for the port table, each
  `org/traccar/protocol/*Protocol.java` for `setSupportedDataCommands` / `setSupportedTextCommands`
  and the `TrackerServer` constructors). Output: `docs/protocols/traccar-6.18.1-protocols.tsv`.
- Traccar's own API surface for commands: `org/traccar/api/resource/CommandResource.java`,
  `org/traccar/database/CommandsManager.java`, `org/traccar/model/Command.java`.
- Standard attribute names: `org/traccar/model/Position.java`.
- Our side: the files named in section 1, at `main` `015fd9e`.

## Appendix B: the 69 activation entries against Traccar

Grouped by what we can honestly say today (69 seeded rows, 61 of them with no protocol family). "Candidate" means the name or the decoder evidence points
at that protocol and a decode test on a real device is what confirms it.

**Candidate by name or decoder evidence (T2 material):** Atrack (`atrack`), Carscop (`carscop`),
EELink (`eelink`), Fifotrack (`fifotrack`), Meitrack (`meitrack`), Minifinder (`minifinder`),
Ulbotech (`ulbotech`), Xexun (`xexun`), Aplicom (`aplicom`), Arknav (`arknav`), Arnavi (`arnavi`),
Astra Telematics (`astra`), BCE (`bce`), CalAmp (`calamp`), cGuard (`cguard`), Galileosky (`galileo`),
Gator (`gator`), GoSafe (`gosafe`), Huasheng (`huasheng`), Xirgo / Xirgo Global (`xirgo`), Mictrack
(`mictrack`), Naviset (`naviset`), Tramigo (`tramigo`), Totem Tech (`totem`), Topflytech
(`topflytech`), Suntech (`suntech`), Skypatrol (`skypatrol`), Ruptela (`ruptela`), Pretrace
(`pretrace`), Orion (`orion`), Oigo (`oigo`), Teltonika (`teltonika`), Concox (`gt06`), Digital
Systems Tytan (`tytan`, UDP only).

**Needs identification (T3):** Auto Leaders, Coban (usually `tk103`), TKStar, LKGPS, Kingneed,
Reachfar, Cantrack, Jimilab, Bitrek, Benway, Bofan, Atlanta Systems, Jamtrack, Keson, TrackingFox,
Eview, JV200, Huabao (often `jt808`). Each needs one capture or one device on a test port, then the
same T2 path.

**Not covered by name, and worth checking against the family they actually speak:** Queclink (the
`gl200` decoder handles GL200/GV300/GV50/GV500), Concox GT02/GT03 (the `gt06` family).

## Appendix C: verification commands (unchanged by this plan, listed so phase tests reuse them)

```bash
npm ci
npm run check:architecture
npm run build:libs
DATABASE_URL="${AWCIT_TEST_DATABASE_URL:?set a disposable test URL}" npm run db:migrate
npm test
node scripts/db/sync-protocols.mjs            # dry: read the drift
node scripts/db/sync-protocols.mjs --apply
node scripts/db/classify-device-routes.mjs --traccar-db "$TRACCAR_DB_URL"
```

Every phase's PR states what ran, what failed, what was skipped, and the one row that only the live
server can prove.

# The protocol catalog, and the four states a protocol can be in

Phase 0 of `docs/PROTOCOL-SUPPORT-PLAN.md`. No device changes path, no port moves, and nothing here
was deployed: it is the catalog the rest of the plan is built on, plus the checks that stop it going
quietly wrong.

## 1. Catalogued is not supported

A protocol can be in four states, and they are never collapsed into one "supported" flag:

| State | What it means | Can a device be registered with it? |
| --- | --- | --- |
| `catalogued` | Traccar 6.18.1 decodes it. We have never switched it on, no port is published, no identity rule has been written down. | **No.** Refused by the API with "catalogued but not enabled". |
| `enabled` | Its port is published and its Traccar row is not `DISABLED`. It is a decision someone made. | Yes |
| `tested` | Our own tests or the simulator drive it end to end on a disposable database. No real device has reported through it. | Yes |
| `verified` | A real device of this protocol has reported through it to the live system. | Yes |

Today: 269 catalogued, 1 tested (`gt06`), 1 verified (`teltonika`). `gt06` is tested rather than
verified because the live check that the client's own device still reports through the gateway after
the migration is still open (`docs/PROTOCOL-ROUTING-ACCEPTANCE.md` §2), and calling it verified before
that would be the exact overclaim these four states exist to prevent.

The state lives in `packages/protocols/src/overlay.ts`, one hand-written entry per protocol. A
protocol may not leave `catalogued` without one: `validateRegistry` refuses it, because leaving means
writing down the identity rule, the decoder, the route and the evidence, and a protocol that skipped
that step would be a device row nobody can reason about.

## 2. Where the catalog comes from

`docs/protocols/traccar-6.18.1-protocols.tsv` and `packages/protocols/src/catalog.generated.ts` are
generated from the pinned tag's own source by `scripts/db/import-traccar-catalog.mjs`:

| Fact | File in the Traccar tree |
| --- | --- |
| protocol ids and default ports | `org/traccar/config/ProtocolConfig.java` |
| TCP / UDP / HTTP / outbound connectors | the `TrackerServer` / `TrackerClient` constructors in `<Name>Protocol.java` |
| accepted command types | `setSupportedDataCommands` / `setSupportedTextCommands`, named as the API names them |
| command type strings | `org/traccar/model/Command.java` |

What the pinned version says, in numbers (all of them asserted by
`apps/api/test/protocol-catalog.test.ts`, so a regenerated table that drifts from the module fails a
test rather than shipping):

| Measure | 6.18.1 |
| --- | --- |
| protocols | 269 |
| with a listening port | 268 |
| TCP | 246 |
| UDP (of which UDP-only) | 58 (22) |
| HTTP endpoints | 23 |
| outbound-only clients | 1 (`orbcomm`) |
| accept data commands | 57 |
| accept SMS text commands | 3 (`totem`, `wondex`, `granit`) |

The three that take text commands take data commands as well; "3 SMS" is not "3 protocols, SMS only".

Updating the catalog to a new Traccar version is a regeneration, not an edit:

```bash
git clone --depth 1 --branch v6.18.1 https://github.com/traccar/traccar.git /tmp/traccar-src
node scripts/db/import-traccar-catalog.mjs --source /tmp/traccar-src \
  --out docs/protocols/traccar-6.18.1-protocols.tsv \
  --emit-ts packages/protocols/src/catalog.generated.ts
node scripts/db/import-traccar-catalog.mjs --source /tmp/traccar-src --check   # exit 2 on any drift
```

`--check` is the guard for CI and for anyone touching the table: it regenerates in memory and compares
both files. The script refuses a tree whose shape it does not understand rather than writing an empty
catalog, which is the failure mode that would look like success.

The version label is read from the tree's `build.gradle` and nothing else. `--version` may confirm it;
it may not replace it. A tree whose version cannot be read is refused (`--version cannot supply it`),
because a label chosen by whoever ran the command is a claim about another release with no source
behind it.

## 3. Ports: an inventory, not a reserved block

There is no reserved range. Traccar assigns one default port per protocol (5001 to 5269) and the
registry records what each one is, so the only honest rule is the one the inventory produces:

1. a family keeps **its own Traccar default port**;
2. **5027 stays Teltonika's and 5023 stays GT06's**: both were promised to the client and neither is
   reassigned by anything in this work. Who owns 5027 changed on 2026-12-22 - Traccar decodes Teltonika
   there now, so the port is published by the Traccar compose file - but the number the devices use
   did not move (`docs/TELTONIKA-VIA-TRACCAR.md`);
3. a port is **published only while its protocol is enabled**, so the exposed surface equals the
   families actually in use;
4. a number is chosen by hand **only when the inventory shows a conflict**, and then it must be free
   in the catalog, free on the host, and recorded in the registry so the next person sees the decision.

`portInventory()` returns the assignments for every enabled protocol (port, owner, public, lifecycle,
`portSource`, `catalogTransports`, `awcitTransports`) plus the catalog protocols whose default port is
the same number. Today it is two rows, 5023/traccar and 5027/awcit-ingest, with no conflicts.

The two transport lists are separate because they answer different questions. `catalogTransports` is
what Traccar's own source supports for the protocol; `awcitTransports` is what we accept on that port.
For Teltonika the catalog says tcp **and** udp, and we accept **tcp only**: `apps/ingest` is a TCP
server, so a device pointed at udp would send into a port that never answers it. A single `transports`
field would have said "udp works here", which is false.

`scripts/db/check-ports.mjs` (`npm run check:ports`, and part of `npm test` after `build:libs`) reads
**both** compose files this repository holds and holds them against the inventory:

| File | Whose ports it may publish |
| --- | --- |
| `docker-compose.yml` | ours: 5027, the ingest listener |
| `deploy/traccar/docker-compose.traccar.yml` | Traccar's: 5023, GT06 |

For each published mapping it checks the whole thing, not just the host number: the container port
has to be the port the protocol listens on (`5027:9999` is a mapping nothing can reach), the transport
has to be one we accept (`5027:5027/udp` is not), and neither file may publish a port that belongs to
the other. Both the inline list form and the block form are read, because the Traccar file uses the
block form with a transport suffix.

Correction: an earlier version of this section said the Traccar port was "declared in Traccar's own
config on the server, which this repository does not read". That was wrong about this repository:
`deploy/traccar/docker-compose.traccar.yml` is in it, and it publishes `"5023:5023/tcp"`. The check now
reads it.

What the check still does not do: read the server's live configuration. It says so in its own output
(`[scope] repo files only ...`), because a file in the repository is not proof of what is running. The teltonika conflict with Traccar's own
default 5027 is resolved the way it has to be: Traccar's `teltonika` row is `DISABLED`.

A protocol whose only transport is `outbound` cannot be enabled at all (`validateRegistry` refuses
it): we connect out, so a customer's device has nowhere to point.

## 4. Registration: the protocol and the model

`POST /devices` and `PATCH /devices/:id` now check two things they did not:

- **The protocol must be enabled.** A catalogued protocol has no published port and no agreed route,
  so a device registered against it would be a row that never reports. The API answers
  `protocol "<id>" is catalogued but not enabled, so a device of it could never report`.
- **The model must not belong to another protocol.** The catalog knows a few models per family, not
  every variant ever shipped, so an unrecognised string is stored as typed and the device still works.
  A model the catalog knows under a *different* protocol is refused (`model "FMB920" is a teltonika
  model, not a gt06 one`), because that is a device registered against the wrong decoder and nothing
  downstream can tell afterwards. A known model also fills `modelId`, which is what the dashboard will
  use once it shows models instead of a free-text field.

`GET /protocols` returns only the enabled protocols, with their lifecycle, models and command types.
The command types come back as `catalogCommands` (what Traccar's source says the protocol supports),
next to `implementedCommands` (empty) and `canSendCommands: false`, because nothing in this repository
sends a command to a device. The catalog's list is a fact about Traccar, not a feature here.
The 269 catalogued ones are visible in the table and in the sync report, never in the dropdown.

## 5. Which protocol actually decoded a record

Every forwarded position carries `position.protocol`: the protocol Traccar says it used. Our device
row carries the protocol the device was registered as. They are compared in `ForwardIngest`, which is
the same code path for the forward endpoint **and** for replay, backfill and repair, so one check
covers every way a record can arrive.

| Record says | Registered as | Verdict |
| --- | --- | --- |
| `gt06` | `gt06` | stored |
| nothing | `gt06` | stored, counted in `protocolUnknown` |
| `teltonika` | `gt06` | refused with `protocol-mismatch` when `PROTOCOL_ENFORCEMENT=1`; stored, logged and counted when it is not |

The flag is off by default and has the same shape as `ROUTE_ENFORCEMENT`, for the same reason: a rule
that refuses data should be measured against the real fleet before it is allowed to drop anything.
`metrics()` reports both counters, so a flag that is off still shows the size of what it would refuse,
and a forwarder that stops sending the field shows up as a number instead of a silence.

Absent is not mismatch. A payload shape without the field is a missing fact, and refusing positions
over a diagnostic field would be a worse failure than the one it prevents.

The comparison is direct (`device.protocol` against the reported id), which is only sound while our
registry id is Traccar's id. `apps/api/test/protocol-catalog.test.ts` asserts that for every
Traccar-decoded entry, so the assumption cannot rot silently.

## 6. The projection, and what it proves

`scripts/db/sync-protocols.mjs` writes `protocols` and `device_models` from the registry and reports
drift. The hash is computed from the row **as the database holds it**, not from the registry entry
alone: hashing the registry and comparing it to a stored copy of itself cannot see a hand edit,
because a hand edit leaves the old hash behind. Measured on a disposable database:

| Step | Result |
| --- | --- |
| dry run on an empty table | 269 protocols + 6 models missing |
| `--apply` | 275 rows written |
| dry run again | 0 drift, 0 written |
| one row's `lifecycle` edited by hand | `protocol-drift`, `differs in lifecycle` |
| `--apply` again | 0 drift |

`--apply` with no `--db` used to throw (`--apply` was read as the value of a missing `--db`), which is
why the one command that writes the projection could not be run against `DATABASE_URL` alone. Fixed
here, and now checked by `scripts/db/test/sync-protocols-args.test.mjs`: `--apply --db`, a non-postgres
value and `--db --apply` all stop before a connection is opened.

### The counts, exactly

| Number | What it counts | Where it comes from |
| --- | --- | --- |
| 269 | protocols Traccar 6.18.1 can decode | Traccar's source tree, one row per protocol |
| 2 | protocols we accept devices of | the overlay: `teltonika` (verified), `gt06` (tested) |
| 6 | device models anyone has written down | the overlay, for those two protocols only |

The 6 is not a shortfall of the import: Traccar's protocol source carries no model list, so the catalog
cannot supply models at all. Every model in this repository was typed into `overlay.ts` by a person,
and the only ones there are the models of the two protocols in use. Importing a real model list is
Phase 0B (`docs/protocols/phase-0b-device-models.md`), which reads the fleet's own device rows rather
than a catalog that does not have them.

## 7. What this phase does not do

No port is published, no Traccar row is enabled, no device moves between decoders, and the client's
two ports are untouched. `PROTOCOL_ENFORCEMENT` stays unset, so the new check counts and does not
refuse. Phase 1 (attribute normalisation) is the next branch.

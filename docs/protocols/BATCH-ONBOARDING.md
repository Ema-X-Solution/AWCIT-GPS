# Adding protocols in batches

The goal is one organised operation that adds twenty protocols, not twenty projects. This document is
the plan for getting there: what a generator can write, what a person must decide, where a conflict is
caught, and what every protocol has to prove before it can be switched on.

Nothing here changes the production deployment. Ports 5027 (our ingest, Teltonika) and 5023 (Traccar,
GT06) are not touched, and 5004 is not opened on production in this phase: GL200 runs in the isolated
lab only.

## 1. Where we are, in numbers

From `packages/protocols/src/catalog.generated.ts` (Traccar 6.18.1, generated from the pinned tag's own
source by `scripts/db/import-traccar-catalog.mjs`):

| Fact | Count |
| --- | --- |
| Catalog entries | 269 |
| With a TCP listener and a port (a device can point at us) | 246 |
| TCP only | 187 |
| TCP + UDP | 36 |
| TCP + HTTP | 23 |
| UDP only (no TCP listener) | 22 |
| Outbound only (no listener) | 1 (`orbcomm`) |
| Default ports shared by two TCP protocols | 0 |
| Default port range | 5001..5269 |
| Protocols with a manifest today | 2 (`teltonika` 5027, `gt06` 5023) |
| Remaining to classify | 267 |

Two facts decide the shape of the work:

- **Traccar 6 opens every protocol's port by default (5001-5269).** `deploy/traccar/traccar-init.mjs`
  switches all of them off except GT06 on 5023, and the Traccar container publishes only 5023. So
  enabling a protocol is not a Traccar setting alone: it is a published host port, a Traccar server row
  for that port, a manifest, a projected `protocols` row, and an entry in `DEVICE_PUBLISHED_PORTS`.
- **No two protocols share a default port.** A batch therefore needs no negotiation, only allocation
  inside a reserved band and a check that the band is still free.

## 2. What the generator writes, and what it refuses to write

`scripts/protocols/generate-manifests.mjs --batch <file> --out packages/protocols/protocols/`

Input: a batch file listing protocol ids, plus optional per-protocol overrides a person supplies.

For each id it emits a manifest from the catalog, filling only what the catalog proves:

| Field | Source | Automatic |
| --- | --- | --- |
| `id` | catalog | yes |
| `decoder` | `traccar` (a catalogued protocol is Traccar's until a decoder of ours exists) | yes |
| `route` | `gateway` (follows from the decoder) | yes |
| `listenerPort` | allocated by the port allocator (§3) | yes |
| `public` | batch policy: `true` only for a port the deployment publishes | yes |
| `lifecycle` | `catalogued` | yes |
| `identifierType` | `imei` for a batch declared `imei`, else left out | per batch |
| `manufacturer`, `name` | not in Traccar's source | **no** |
| `models` | not in Traccar's source | **no** |
| `notes`, `evidence` | a person's claim | **no** |

A field the generator cannot prove is left out, and `validateManifest` refuses the file until a person
fills it. That is the same rule the release already applies: a missing field is visible in a diff, a
guessed one is not. The generator never writes a manufacturer, a model list, an evidence record or a
`verified` lifecycle.

The generator is idempotent: an existing manifest is never overwritten. `--check` reports what a batch
would produce without writing, which is what a reviewer reads before the files land.

## 3. Ports: allocation and conflict detection

One function, one place: `packages/protocols/src/ports.ts`.

```
allocate(batchIds, { reserved: [5023, 5027], band: [5001, 5269], taken: <enabled protocols> })
  -> Map<id, port>, conflicts[]
```

Rules, in order:

1. A protocol keeps the port Traccar's own row uses when that port is free; a device is configured with
   Traccar's documented default, and moving it is a surprise for whoever installs the device.
2. Reserved ports are never allocated: 5023 (GT06), 5027 (our ingest), and anything in
   `DEVICE_PUBLISHED_PORTS` that belongs to another owner.
3. A port already claimed by an enabled protocol is a conflict, not a re-use. `registry.ts` already
   refuses two enabled protocols on one port; the allocator refuses it earlier, with the batch in hand.
4. A port outside the band, or one that another service on the host listens on, is a conflict.
5. `5004` is reserved for GL200 in the lab. On production it stays unallocated until it is approved.

The allocator's output feeds three places, generated rather than hand-edited:

- the manifests' `listenerPort`;
- `deploy/traccar/ports.generated.json`, read by `traccar-init.mjs` (which Traccar server rows to
  enable) and by the compose file's published ports for the batch;
- the deployment's `DEVICE_PUBLISHED_PORTS` value for that batch.

The check runs in three places so a conflict cannot reach production: the generator (before writing),
`sync-protocols.mjs` (before projecting), and the api's readiness path (a port that is not published is
`canActivate: false`).

## 4. One shared test suite, reused per protocol

`packages/protocols/test/protocol-contract.ts` exports a single suite that every protocol's test file
calls with a small fixture:

```ts
runProtocolContract({
  protocolId: 'gl200',
  identifier: '869300000999001',
  frames: 'apps/ingest/test/fixtures/gl200.jsonl',   // optional: only for a decoder of ours
  labOnly: true,
});
```

What the contract proves, per protocol, on a disposable database:

| Check | Automatic | What it catches |
| --- | --- | --- |
| The manifest validates and its port is allocated | yes | a half-filled manifest, a duplicate port |
| `sync-protocols` projects exactly one row, `suspended` | yes | a projection that activates on its own |
| Registration refuses a device while `suspended` | yes | a protocol that accepts devices while off |
| Activation refuses when the listener is down, allows when it is up | yes | the four-state table, per protocol |
| A position is stored, a receipt is written, the vehicle state updates | yes | a route that silently drops records |
| Suspending mid-walk defers the sweep, and resumes on reactivation | yes | the deferral path |
| A record of another protocol is refused | yes | a cross-protocol leak |
| The port is reachable from the api container in the lab | lab | the address readiness measures |

What stays manual, and is recorded as such: a real device of the protocol reporting through the
deployment (`evidence.kind: physical`), which is the only thing that makes a protocol `verified`.

## 5. The 267, classified

| Bucket | Count | What it needs before it can be in a batch |
| --- | --- | --- |
| TCP listener, unique default port, IMEI identity | 244 (upper bound; see below) | manifest + allocation + the contract suite |
| UDP only (no TCP listener) | 22 | a UDP listener story: the host publishes TCP today, and `ListenerProbe` is a TCP connect, so `listenerHealthy` cannot be measured for these |
| Outbound only | 1 (`orbcomm`) | not device-facing: nothing to activate |
| Non-IMEI identity (serial or ICCID) | to be measured per batch | an identity decision per protocol, since `devices.imei` is the pairing key today |

The 244 is an upper bound: it includes protocols whose devices identify by serial or ICCID, which the
first batch avoids rather than guesses. Each batch file names its protocols, and the generator reports
which of them the batch cannot cover, with the reason.

## 6. GL200 first (the lab proof)

Branch `feat/gl200-protocol-batch`, isolated lab, real Traccar, no production activation.

1. Manifest `packages/protocols/protocols/gl200.json`: decoder `traccar`, route `gateway`, port 5004,
   `identifierType: imei`, lifecycle `catalogued` until the lab proves it, then `tested` with
   `evidence.kind: simulator`.
2. Lab compose (`deploy/lab/`): a real `traccar/traccar:6.18.1` on the lab's own network with its own
   database, publishing `127.0.0.1:25004:5004` only, plus the init script enabling exactly `gl200` on
   5004. The lab's forward endpoint is the only path into our ingest.
3. The contract suite runs with `frames: fixtures/gl200.jsonl` (recorded or synthesised Queclink
   frames) and asserts the same seven checks every protocol will assert.
4. Exit criteria: a GL200 device (simulated bytes in the lab) appears through the forward path, its
   positions are stored with receipts, the sweep recovers a gap, suspension defers, and activation is
   refused while the listener is down. Nothing on production changes: 5027 and 5023 untouched, 5004 not
   published.

## 7. The first batch after GL200

Chosen from the 5001-5022 band, where a port is free, the listener is TCP, and the identity is IMEI:

`gps103` (5001), `tk103` (5002), `gl100` (5003), `t55` (5005), `xexun` (5006), `totem` (5007),
`enfora` (5008), `meiligao` (5009).

Criteria for the batch, stated so the next batch can be chosen the same way: TCP listener with a unique
default port; IMEI identity; no command types needed for the first release; a manufacturer and a model
list a person can write down; and a device in the field we could later verify physically.

The batch is delivered as one pull request containing: eight manifests, `ports.generated.json`, the
Traccar init list, the compose port block, eight fixture files for the contract suite, and one line in
`docs/protocols/BATCH-ONBOARDING.md` recording what was added. The review reads the manifests and the
allocation table; it does not read eight copies of the same test.

## 8. Manual and automatic, side by side

| Step | Who |
| --- | --- |
| Manifest skeleton from the catalog | automatic |
| Port allocation and conflict check | automatic |
| `traccar-init` list and compose port block for a batch | automatic (generated) |
| Projection into `protocols` (all `suspended`) | automatic (`sync-protocols`) |
| Contract suite per protocol | automatic |
| Manufacturer, display name, model list | **manual** (not in Traccar's source) |
| Identity rule when it is not an IMEI | **manual** decision |
| Evidence: simulator, capture or physical | **manual**, recorded per protocol |
| Approving a batch and its port band | **manual** (you) |
| Opening a port on production, switching a protocol on | **manual** (operator action, audited) |
| Load test before a batch goes live | **manual** trigger, automatic assertions |

## 9. Risks this plan carries

- **Traccar memory.** The gateway runs with a 384 MB heap and a 640 MB cap. Opening twenty protocol
  listeners is cheap; twenty *busy* protocols is not, and the 200-vehicle load test is where that shows.
  A batch is opened on the lab first, and production ports are opened per protocol as they are adopted.
- **Host ports are a finite, visible resource.** Every published port is a line in a compose file and a
  firewall rule; the allocator keeps them in one table so a batch cannot quietly take a number another
  team expects.
- **UDP-only protocols cannot be measured by a TCP probe.** They stay out of batches until a probe that
  speaks their transport exists; switching one on without a readiness check would be the "activated but
  nothing answers" case this release removed.

# What a position carries, and what must never change about it

Phase 1 of `docs/PROTOCOL-SUPPORT-PLAN.md`. No port, no Traccar row, no deployment: this changes what
a forwarded record is *read as*, not how it arrives.

## 1. The map

Traccar normalises the wire format of 269 protocols but not the names inside it. Until now our reader
knew one family's vocabulary: it took the battery percentage from Teltonika's `io113` and ignored
Traccar's own standard keys. A GT06, Ruptela or Suntech device therefore arrived with no battery
level, no odometer and no fuel, which is the difference between "we support the protocol" and "the
card shows the right number".

| Traccar key | Our attribute | Unit | Note |
| --- | --- | --- | --- |
| `ignition` | `ignition` | boolean | drives the idle/moving state machine |
| `motion` | `movement` | boolean | not part of a record's identity |
| `power` | `externalVoltageMv` | millivolts | Traccar sends volts |
| `battery` | `batteryVoltageMv` | millivolts | |
| `io113` | `batteryLevelPct` | percent | Teltonika's IO element, kept first for compatibility |
| `batteryLevel` | `batteryLevelPct` | percent | **the standard key, read from now on**; `io113` wins when both are present |
| `rssi` | `gsmSignal` | dBm | |
| `odometer` | `odometerM` | metres | new; maintenance and reports need it |
| `fuelLevel` | `fuelLevelPct` | percent | new |
| `fuel` | `fuelLitres` | litres | new |
| `driverUniqueId` | `driverId` | text | new |
| `vin` | `vin` | text | new |
| anything else | `raw.<key>` | as sent | bounded, see §2 |

A value that is present is a value **even when it is zero**: a battery at 0%, a tank at 0 litres and
an odometer at 0 metres are things a device says. A key that is absent stays absent, so a device that
never reported a battery level cannot look like 0%. `reportedNumber`, `reportedBoolean` and
`reportedString` in `packages/core/src/attributes.ts` are the one rule for all three cases.

## 2. The raw bag has a ceiling

Every unmapped key is kept under `raw.`, because a family we onboard later should be mapped from data
we already hold rather than from history we never stored. Kept, not accumulated without limit:

| Bound | Value | Why |
| --- | --- | --- |
| keys | 64 | a real decoder reports tens of IO elements, not hundreds |
| key length | 64 | |
| value length | 128 | a long string is truncated, not dropped: its beginning is still a fact |
| total size | 4096 bytes | one row must not become a kilobyte of diagnostics |
| media keys | never | `image`, `photo`, `video`, `audio`, `voice`, `media`, `thumbnail`, `snapshot` arrive as base64 inside the position and belong in object storage |

What it dropped and whether it truncated are reported by `boundedRawAttributes`, so the bound is a
number someone can see rather than a silent cut.

## 3. The identity did not move, and that is the point

`batteryLevelPct` is one of the five attributes a record's identity hashes (`IDENTITY_ATTRIBUTES` in
`packages/core/src/position-identity.ts`), and that identity is part of the primary key of `positions`.
Filling it from a new source key would have changed the hash of every already-stored record, and the
first replay would then have written a second row for every fix already in the database.

So the identity is computed from a **frozen projection**: the same five values, from the same source
keys as before (`io113`, `power`, `battery`, `ignition`), while the stored attributes carry the full
map. A record's card gets richer; the row an existing record is does not change.

Three tests hold that, and they are the reason this change is safe to deploy over live history:

| Test | What it proves |
| --- | --- |
| `apps/ingest/test/forward-attributes.test.ts` | the three payloads (Teltonika, a GT06-style family, a family that reports none of it) produce the **same fingerprints as before the change**, pinned as constants, while their stored attributes gained the new values |
| the same file | a record that differs only in a value outside the identity is one record (as before), and one that differs in `ignition` is two |
| `apps/ingest/test/forward-attributes.e2e.test.ts` | a row written by the old code with the old attributes and the old fingerprint is still **one row** when the same Traccar position is ingested again, and the stored row is not rewritten |

## 4. What this changes for a device already reporting

Teltonika devices keep every value they had, and gain the IO elements that used to be thrown away
(`event`, `priority`, `distance`, `totalDistance`) under `raw.`. That is a few dozen bytes per row and
no change to any value the dashboard reads.

A gateway family that reports `batteryLevel`, `odometer`, `fuelLevel`, `driverUniqueId` or `vin` now
shows them instead of nothing. Rows written before this change keep the attributes they were written
with; the map applies to what arrives from now on, because rewriting history to add a battery reading
is not something a display change should do.

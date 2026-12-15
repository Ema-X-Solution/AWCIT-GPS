# Storing device time and fix time as two columns

A `positions` row keeps one timestamp, `ts`, which is the fix time. The fingerprint hashes the device
time and the fix time separately, so for any record whose device clock differs from its GPS fix time
the row no longer holds everything its identity was built from. Teltonika reports one time, so this has
not bitten us yet. A platform that speaks several protocols cannot be built on that assumption.

## Shape

An additive expand step, not a rewrite:

```sql
ALTER TABLE positions ADD COLUMN device_time TIMESTAMPTZ(3);
```

- Nullable. Historical rows that cannot be recovered stay NULL forever, and a NOT NULL column would
  have to be filled with a guess to exist at all.
- No default. A default of `ts` would silently claim every old row has a proven device time.
- On a partitioned table this is a catalog change: no row rewrite, no long lock.
- It belongs in a migration numbered **before** `0025_position_identity_contract`. The contract is
  meant to be the end state of the identity work; adding a column after it would leave the end state
  incomplete. Migration order is lexicographic, so a name between `0024` and `0025` (for example
  `0024b_device_time`) applies in the right place on a fresh database, and applies as the next
  pending migration on a database that is already past it.

## What fills it

- **Device path** (our own listener): `device_time = ts`. The protocol carries one time.
- **Forward path**: `device_time` from Traccar's `position.deviceTime`, falling back to the fix time
  when it is absent. That is the value the hash already uses today.
- **Replay path**: the same, because it builds its records with the same function.
- **Fingerprint**: unchanged in behaviour. It hashes `device_time ?? ts` and `ts`, which is exactly
  what it does now, so no stored fingerprint changes meaning on the day the column appears.

## Backfilling the new column for existing rows

Three cases, in this order:

1. The stored fingerprint reconstructs from `(ts, ts)` under either the six-decimal or the
   seven-decimal function. Then the row was hashed with one time, so `device_time = ts` is proven, not
   assumed.
2. The row carries `traccar_position_id` and Traccar still holds that position, and the row's
   coordinates and speed match Traccar's for that id. Then Traccar's `devicetime` and `fixtime` are the
   times the hash was built from, and the rebuilt fingerprint is checked against the stored one before
   the value is trusted. `device_time` is set from Traccar's `devicetime`.
3. Everything else: `device_time` stays NULL. That is the honest state: the row does not know its own
   device time, and no script can invent it. These are rows that arrived on the device path before the
   column existed and whose Traccar copy is gone (retention keeps a day).

## What this does not fix

Rows in case 3 keep a fingerprint computed under an unknown device time. Their identity is still the
one the database has been enforcing, so deduplication of a resend works exactly as it did; what is lost
is the ability to recompute the hash from the row. Any future precision or canonicalisation change has
to treat those rows as frozen, which is a reason to get the column in before the next such change
rather than after it.

## Order of work

1. Add the column and fill it on every write path. No behaviour change.
2. Backfill it with the three cases above, resumable, reporting the counts per case.
3. Re-fingerprint the rows whose times are proven (see `refingerprint.mjs`), which is the pass the
   precision change needs.
4. Apply `0025_position_identity_contract`.

# Filling fingerprints on rows that were written before they existed

The contract migration (`0025_position_identity_contract`) makes `positions.fingerprint` NOT NULL and
part of the primary key. It refuses to run while any row has no fingerprint, on purpose: a missing
fingerprint is a write path that skipped it, and inventing one silently would hide that.

The live server has exactly that state. Every position written before migration `0014` added the
column has `fingerprint = NULL`, so the contract cannot be applied there until those rows are filled.

## What computes the value

`positionFingerprint` in `packages/core/src/position-identity.ts`, the same function every write path
uses (`PositionWriter.save`, the forward endpoint, the replay job).

Use the seven-decimal coordinate writer for both backfill and ingest. Drain older writers before
switching, including during rollback. Older binaries cannot recognise seven-decimal hashes.
Strict comparisons read stored hashes directly, so use fresh fixtures for protocol proofs and
reconcile historical digests separately. Do not rewrite existing keys during the NULL backfill.

The backfill must call that function. It must not reimplement the hash in SQL:

- The fingerprint is sha256 over a canonical form: IMEI, device time, fix time, latitude, longitude,
  speed, and the sensor payload with its attribute keys sorted. A SQL version would have to reproduce
  the canonicalisation exactly, including how doubles are formatted and which time is used when device
  time and fix time differ.
- If it is even slightly different, the old row's fingerprint never equals the fingerprint a
  re-delivered record computes, so the same record is stored a second time. The deduplication the key
  exists for would be broken for the entire history, and it would look fine at the time: the backfill
  fills the column, the migration applies, and the duplicates appear later, on the first replay.
- The IMEI is not on `positions`; it lives on `devices`. The backfill joins for it, which is another
  reason it is application work rather than a migration statement.

## Shape: a separate resumable command, not a migration step

A migration step cannot call TypeScript, and it runs inside one transaction with a lock held. The
backfill is its own command:

- **Selection**: `SELECT ... FROM positions WHERE fingerprint IS NULL ORDER BY ts, device_id LIMIT n`.
- **Write**: one `UPDATE positions SET fingerprint = v.fingerprint FROM (VALUES ...) v(...)` per batch,
  in its own transaction, so a batch is the unit of both progress and failure.
- **Progress is implicit**: rows leave the `NULL` set as they are filled. There is no cursor to get out
  of step with the data, and no state table to repair.
- **Interruption**: killing it costs at most the batch in flight. Re-running continues from whatever is
  still NULL. Running it twice in a row is a no-op the second time.
- **Concurrency**: it runs in maintenance mode next to the live service. New rows arrive already
  filled, so the NULL set only shrinks. A batch update takes row locks on rows nobody else is writing.
- **Finish**: when `SELECT count(*) FROM positions WHERE fingerprint IS NULL` is 0, the contract
  migration can run. That count is the gate, and it is the same check the migration performs itself.

## Order of operations on the server

1. Deploy the phase-1 application (writes the fingerprint, key still `(device_id, ts)`).
2. Run the backfill until no NULL remains.
3. Apply `0025_position_identity_contract`.
4. Keep the previous application release available: it works against the new key, which
   `scripts/db/expand-app-proof.mjs` proves.

## Timing at fleet scale

Not measured yet. The plan is to build a populated pre-expand database (the expand schema with rows
that have no fingerprint), run the backfill over it, and record rows per second at a known size, then
extrapolate to the live server's row count and label the extrapolation as such. What matters for
planning is throughput and the size of one batch, not the total: the command is resumable, so it can
be run in windows.

## Verification after the backfill

- No row left with a NULL fingerprint.
- Row count unchanged, and the content checksum unchanged.
- A spot check that a record fetched again from Traccar matches the stored row by fingerprint, which is
  the property the whole key depends on.

# Retention: two stores, two policies, one safe handover

| Store | Kept | Where the policy lives |
| --- | --- | --- |
| Traccar's positions (the buffer) | 7 days | `scripts/db/traccar-retention.mjs --days 7`, run deliberately. Traccar 6.18.1 has no retention setting: `database.historyDays` was removed in 4.12, so nothing deletes from `tc_positions` unless we do. |
| Our vehicle history (`positions`) | 12 months | `RETENTION_MONTHS` (default 12) → `drop_expired_positions`, run by `Maintenance` every six hours. |
| Raw packets | 14 days | `RAW_PACKET_RETENTION_DAYS` (default 14), same job. |
| Trips and alerts | 12 months | same job, `RETENTION_MONTHS`. |
| A late arrival, in either store | protected 7 days after it arrives | `LATE_ARRIVAL_GRACE_DAYS` (default 7), migration 0027. |

The two stores are separate on purpose. Shortening Traccar's window must never shorten the history we
keep, and lengthening our history must not depend on Traccar still holding the same positions.

## The handover

A position may leave Traccar only once our replay has confirmed it read that device past it, because
until then Traccar holds the only copy. `traccar-retention.mjs` therefore uses the later of two bounds:
older than the retention window, and older than the device's confirmed replay cursor
(`device_replay_state.last_to`). A device with no cursor protects everything it holds — measured on the
local Traccar store: 1,011 devices, all without a cursor, 0 rows deletable; after giving one device a
cursor, exactly that device's 21 positions became deletable and the other 1,010 stayed protected.

## What a late arrival does now

Retention compares a row's own time with a cutoff, so a device that has been offline uploads history
that is already past it. Measured before the fix, on awcit_refp_test: with the cutoff at one month, a
three-month-old and a six-month-old position, both arriving seconds earlier, were deleted by the next
`drop_expired_positions(1)`. With the configured default of twelve months, a three-month and a
six-month arrival survived while a thirteen-month and an eighteen-month arrival were deleted. So the
window is what the configuration says; what was missing was any distinction between "old data we chose
not to keep" and "data that just arrived and may be the only copy".

Migration 0027 adds the grace window: a row is deleted only when it is past the cutoff **and** it has
been here longer than `LATE_ARRIVAL_GRACE_DAYS`. A partition that still holds a late arrival is not
dropped; its expired rows are deleted individually and the partition goes on a later run. Measured:
with a twelve-month window and a seven-day grace, a thirteen-month-old arrival from today survived, a
thirteen-month-old arrival from thirty days ago was deleted, and a partition from 2025 that held one of
each kept the late row and removed the old one.

## What it costs (measured, not extrapolated)

Database `awcit_ret14_test`, contract schema partitioned by month, 200 synthetic devices at one position
per 10 s for 14 days: **24,192,000 rows, 15 GB total, 7,875 MB table, 7,034 MB indexes, 646 bytes per
row**. Those rows carried a 96-character fingerprint; at the real 64 characters it is about 580 bytes
per row.

| Measurement | Result |
| --- | --- |
| Bulk load, per day of 1,728,000 rows | 13-15 s |
| Delete one day (1,728,000 rows) by ts at 24.2M rows | 5,047 ms |
| Same delete at 5.2M rows | 1,663 ms |
| VACUUM ANALYZE after the delete | 5,905 ms, table size unchanged (space reused, not returned) |
| Second day's delete | 4,621 ms |
| Out-of-range late arrival, deleted by the next retention run | 31 ms |

Deletion cost grows with the table, roughly 3x between 5.2M and 24.2M rows, so it does not extrapolate
linearly; the figures for other device counts in the report are extrapolated from the size measurement
and should be re-measured at the scale that matters. `scripts/db/retention-bench.mjs` re-runs the whole
measurement on any database.

## Serving a database in the pass's window

Between the restore pass and migration 0025, a database holds unverified identities on the expand key,
where only one row can exist per instant. A distinct record arriving for one of those instants is
dropped by the key — by every release, not just the old one. `assertIdentityWindow` now refuses to start
the ingest service against such a database, and the pass and 0025 have to land in the same window.

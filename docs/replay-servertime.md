# Replay reads Traccar by `serverTime`, not `fixTime`

## The defect

Replay progress is a `(serverTime, positionId)` cursor: it records the instant Traccar committed a
row, because that is the only order Traccar commits in. The reader it used - `GET /api/positions?
deviceId&from&to` - filters on **`fixTime`**: Traccar 6.18.1 builds that query in `PositionUtil` from
`fixtime`, the instant the *device* says it took the fix.

The two clocks disagree exactly where recovery matters. A tracker that was offline uploads its buffer
on reconnect: every row is committed now (`servertime = now`) and carries an old `fixtime`. The API
answers a window around the cursor with nothing, the cursor then walks past those rows' `serverTime`,
and no later pass can return them. The position sits in Traccar and never reaches our database, with
no receipt and no warning.

Measured on a real Traccar 6.18.1 + PostgreSQL 16 lab (2026-12-16):

| case | reader | positions read | stored |
| --- | --- | --- | --- |
| 2 fixes 10 days old, committed now, cursor at now | `/api/positions` (fixTime) | 0 | 0 |
| same rows, retention raised to 480h | `/api/positions` (fixTime) | 0 | 0 |
| 4 fixes 10 and 30 days old, committed now | `tc_positions` (serverTime) | 10 | 4 |

The second row is the one that matters: the loss is not the retention window, it is the clock.

## The fix

`REPLAY_READER=sql` (the default whenever a database URL is configured) reads `tc_positions` by
`servertime`, ordered by `(servertime, id)` - the order the cursor moves in. Speed stays in knots, as
Traccar stores it; the payload conversion is the one the forward path already uses.

The account is read-only and needs nothing else:

```sql
CREATE ROLE awcit_replay LOGIN PASSWORD '...';
GRANT CONNECT ON DATABASE traccar TO awcit_replay;
GRANT USAGE ON SCHEMA public TO awcit_replay;
GRANT SELECT ON tc_positions TO awcit_replay;
```

The pool also sets `default_transaction_read_only = on`, so a mistake cannot write to Traccar.

`TRACCAR_REPLAY_DB_URL` carries that account. Without it, replay falls back to the API reader and says
so at startup and in every run log, because that reader cannot recover a late upload.

## What this changes about retention

`REPLAY_RETENTION_HOURS` now bounds **`serverTime`**, which is the useful meaning: how long a device's
commit history is walked. A fix from 45 days ago that is committed today is inside the window. Traccar
keeps rows until its own retention removes them, so the row still has to exist in `tc_positions` for
this to work.

## Verifying against a real Traccar

The lab used for the numbers above is a separate compose project (`awcit-replay-lab`) with
`traccar/traccar:6.18.1`, `postgres:16-alpine`, and the ingest image with `REPLAY_ENABLED=1` and
`REPLAY_READER=sql`. It publishes only Traccar's GT06 port on loopback (`127.0.0.1:15023`) and shares
no network with the live stack.

1. Register a GT06 device in Traccar and in our database (`route = gateway`, `traccar_device_id` set).
2. Send positions with `scripts/loadtest/gt06-simulator.mjs --fixed-ts <ten days ago>` and the forward
   path broken on purpose (a wrong `forward.header` secret), so only replay can recover them.
3. Run the periodic replay with no repair or backfill, and compare `positions` and `traccar_receipts`
   with `tc_positions`.

The API-reader numbers in the table come from the same lab with `REPLAY_READER=api`.

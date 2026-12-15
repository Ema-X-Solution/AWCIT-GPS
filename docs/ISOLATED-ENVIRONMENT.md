# The isolated environment: PostgreSQL 16 and a real Traccar 6.18.1

This is how the branch is tested away from the server. Nothing here touches the AWCIT server: it runs
inside the development sandbox, on its own ports, with its own databases.

## What it is

| Piece | Version | Where |
| --- | --- | --- |
| PostgreSQL | 16.9 | `/downloads/pg16/postgresql-16.9.0-x86_64-unknown-linux-gnu`, data in `/downloads/pg16/data`, port 5435, `timezone = UTC` |
| Traccar | 6.18.1 (`tracker-server.jar`, the same release the server runs) | `/downloads/traccar-env/traccar`, config `conf/traccar-fwd.xml`, web on 127.0.0.1:8082, protocols on their defaults (GT06 on 5023) |
| AWCIT ingest | this branch, `apps/ingest/dist/main.js` | `INGEST_PORT=15027`, `FORWARD_PORT=15038` |
| Databases | `awcit_test` (ours) and `traccar` (Traccar's) | both on 5435 |

Traccar's configuration mirrors the server's, read from the deployed `traccar.xml`: `database.registerUnknown=false`,
`filter.enable=false`, `event.enable=false`, `forward.type=json`, `forward.retry.enable=true`
(delay 5000, count 3, limit 100). The forward target and its header point at the local ingest:
`forward.url=http://127.0.0.1:15038/ingest/forward` and
`forward.header=x-awcit-forward-secret: <local secret>`.

The application database's session timezone is UTC, which is what the server uses.

## Starting it

```sh
# PostgreSQL 16
PG=/downloads/pg16/postgresql-16.9.0-x86_64-unknown-linux-gnu/bin
$PG/pg_ctl -D /downloads/pg16/data -o "-p 5435 -k /tmp -c listen_addresses=127.0.0.1" -l /tmp/pg16.log start

# schema
cd packages/db && DATABASE_URL=postgresql://awcit@127.0.0.1:5435/awcit_test npx prisma migrate deploy

# Traccar
cd /downloads/traccar-env/traccar
PATH=/downloads/traccar-env/jdk-21.0.5+11-jre/bin:$PATH java -jar tracker-server.jar conf/traccar-fwd.xml

# our ingest, on its own ports
cd apps/ingest
DATABASE_URL=postgresql://awcit@127.0.0.1:5435/awcit_test \
INGEST_PORT=15027 FORWARD_PORT=15038 FORWARD_SECRET=<local secret> \
ROUTE_ENFORCEMENT=1 REPLAY_ENABLED=0 LINKING_ENABLED=0 node dist/main.js
```

A device has to exist on both sides before it can report: a row in Traccar's `tc_devices` with its
`uniqueid`, and a row in our `devices` with the same identifier, `route='gateway'` and an entry in
`device_identifiers`.

## What has been proved here

- PostgreSQL 16.9: the whole suite runs on it. Ingest 173 tests in 20 suites, api 77 in 9 suites, all
  passing. (Earlier runs in this session used the sandbox's embedded PostgreSQL 19; the numbers in the
  acceptance matrix are the PostgreSQL 16 ones.)
- A GT06 tracker through the real Traccar, end to end: 4 records sent, 4 acknowledged (p50 5 ms,
  p95 114 ms), 4 rows in Traccar's `tc_positions`, and the same 4 rows in our database through the
  forward endpoint, at 24.75/46.63 and 42 km/h.

## Costs

Traccar's JVM sits at roughly 220 MB resident and under 1% CPU while decoding a single device; the
ingest process is about 120 MB; PostgreSQL about 45 MB. The disk cost of Traccar is its jar plus a
Java runtime, about 400 MB together, and the databases are a few megabytes empty.

# The Traccar stack on the server

Traccar runs as its own compose project (`awcit-traccar`) in `/opt/awcit-traccar`, with its own `.env`,
its own database volume and its own `traccar.xml`. That directory is **not** part of the AWCIT deploy:
`deploy/deploy.sh` resets `/opt/awcit-gps` and never touches it.

That separation cost two minutes of downtime on 2026-12-22. The compose file in the repository asked for
`teltonika:5027`, the server's copy of `init-protocols.mjs` was from 2026-12-15 and ignored the list,
Teltonika stayed switched off, and 5027 had no listener until someone copied the new script across by
hand. Every step exited 0.

## The rule

**The repository owns these files; the server's directory runs them.**

| File | Owner |
| --- | --- |
| `docker-compose.traccar.yml` | this repository |
| `init-protocols.mjs` | this repository |
| `traccar.xml.example` | this repository (an example only) |
| `traccar.xml` | **the server.** It holds the database password, the admin password and the forward secret. It is never copied here and never overwritten by anything in this repository. |
| `.env` | **the server.** Same reason. |

## Before `docker compose up`

```bash
cd /opt/awcit-gps
bash deploy/traccar/install.sh           # copy what differs, keeping the copy it replaces
bash deploy/traccar/install.sh --check   # exit 2 if anything still differs; writes nothing
```

`install.sh` reads `TRACCAR_DIR` (default `/opt/awcit-traccar`) and refuses to run when the directory
does not exist, rather than creating one that would start an empty stack.

## After `docker compose up`

```bash
bash deploy/traccar/verify.sh
```

It checks the three things that failed silently:

1. the files on the host are the repository's (`install.sh --check`);
2. every protocol named in `TRACCAR_ENABLED_PROTOCOLS` is listening on its port;
3. the ingest container publishes none of those ports.

`traccar-init` checks its own work too: after the writes it reads Traccar's protocol table back and
exits non-zero unless every requested protocol is enabled on its port over TCP. A `PUT` that answered
200 is not a listener.

## Tests

`deploy/test/traccar-install.test.mjs` and `deploy/test/traccar-verify.test.mjs` run as part of
`npm run test:scripts`: drift detection, the backup of a replaced file, `traccar.xml` untouched, an
unknown argument refused, and the read-back check against a protocol that was left disabled.

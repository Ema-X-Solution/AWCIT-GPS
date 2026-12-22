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

## The commands account (`commands@awcit.tech`)

The commands screen (`apps/api/src/commands`) posts to Traccar's `/api/commands/send` itself, so the api
needs a token. Not the ingest's: that one is `web.serviceAccountToken`, an administrator. The api gets
an account of its own, created once on the server:

| What | On the live server, 2026-12-23 |
| --- | --- |
| account | `commands@awcit.tech`, name `AWCIT commands` |
| rights | `readonly`, `deviceReadonly`, `deviceLimit=0`, `userLimit=0`, `limitCommands=false`, `disableReports=false` |
| reaches | the `AWCIT Fleet` group only |
| token | `/opt/awcit-gps/.env.api`, read by api-blue and api-green alone |

`limitCommands` and `disableReports` are the two flags that must stay **false**. The send path checks
`limitCommands` (`PermissionsService.checkRestriction`), and `readonly` and `deviceReadonly` do not
stand in its way: it never checks them, so the account can command the fleet and change nothing else.
`disableReports` looks like a sensible restriction and is not one. `GET /api/reports/events` sits in
`ReportResource`, so turning reports off also closes the read the log uses to move a command from «في
انتظار الاتصال» to «وصل». With it on, that call answers 400 `SecurityException: Operation restricted`
and the log never advances. Group and user ids are the server's, not the repository's.

A device joins the group when the ingest registers it (`TRACCAR_DEVICE_GROUP_ID`), so the single group
grant keeps covering the fleet as it grows instead of needing a permission per device.

`.env.api` is a second env file, loaded only by the two api slots (`env_file` in `docker-compose.yml`,
marked `required: false` so a server without it still boots and the screen reports itself as
unconfigured). It holds two lines:

```bash
TRACCAR_URL=http://traccar:8082
TRACCAR_TOKEN=<token for commands@awcit.tech>
```

`git reset --hard` in the deploy leaves untracked files alone, so it survives a deploy exactly as
`.env` does, but a new server needs it created before the commands screen works. Its account password
is held by the owner, never in this repository. To rotate, log in as that account and
`POST /api/session/token` for a new token, replace the line, then `POST /api/session/token/revoke` the
old one.

## Tests

`deploy/test/traccar-install.test.mjs` and `deploy/test/traccar-verify.test.mjs` run as part of
`npm run test:scripts`: drift detection, the backup of a replaced file, `traccar.xml` untouched, an
unknown argument refused, and the read-back check against a protocol that was left disabled.

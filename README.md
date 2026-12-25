# AWCIT GPS

[Architecture guide](docs/ARCHITECTURE.md) · [Instructions for coding agents](AGENTS.md)

Vehicle tracking for AWCIT. Receives data from GPS devices (Teltonika FMB920 first), shows live positions on a map, keeps trip history, and raises on-screen alerts (overspeed, geofence enter/exit).

## Layout

| Path | What it is |
| --- | --- |
| `apps/ingest` | NestJS TCP server (port 5027). Parses device packets, saves them, runs trip and alert rules. |
| `apps/api` | NestJS REST + WebSocket API with JWT login. |
| `apps/web` | Next.js dashboard, Arabic RTL, Leaflet + OpenStreetMap. |
| `packages/core` | Shared types, the device adapter interface, geo helpers. |
| `packages/db` | Prisma schema, migrations (positions are partitioned by month), seed. |

`ingest` and `api` talk through PostgreSQL (`LISTEN/NOTIFY`), so devices keep sending if the dashboard is down.

## Add a new device type

1. Implement `DeviceAdapter` from `@awcit/core` in `apps/ingest/src/adapters/<name>/`. It turns the device's bytes into `NormalizedPosition` records.
2. Register it with a TCP port in `apps/ingest/src/adapters/adapter-registry.ts`.

Nothing else changes.

## Develop locally

```bash
npm install
node scripts/dev-db.mjs          # throwaway PostgreSQL, prints DATABASE_URL (keep it running)
export DATABASE_URL=postgresql://awcit:awcit@localhost:5433/awcit
npm run build:libs && npm run db:migrate
ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=change-me SEED_DEMO=1 npm run seed -w @awcit/db
JWT_SECRET=dev-secret-dev-secret-dev node apps/api/dist/main.js   # API on :4000
node apps/ingest/dist/main.js                                      # TCP on :5027
npm run dev -w @awcit/web                                          # dashboard on :3000
node scripts/simulate.mjs 356307042441001                          # fake device driving around
```

`npm test` runs unit tests. For integration tests migrate a disposable local PostgreSQL database named with a `_test` suffix and set `AWCIT_TEST_DATABASE_URL` to its URL without query parameters. Integration suites erase test data. A lone `DATABASE_URL` is refused.

## Deploy

Merge to `main` runs `.github/workflows/deploy.yml`: build image, push to GHCR, SSH to the server, run `deploy/deploy.sh` (pull, `docker compose up -d`, health check, automatic rollback). Migrations run in the `migrate` service before the apps start.

Server setup, once: clone the repo, copy `.env.example` to `.env` and fill it in (also set `DB_PASSWORD`), put the front proxy in front of `127.0.0.1:3000` (web) and `127.0.0.1:4000` (`/api` and `/ws`). Repository secrets: `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY` (a key limited to this project), `DEPLOY_PATH`. No secrets live in this repo.

If ports 3000/4000 are taken on the server, put a `docker-compose.override.yml` next to `docker-compose.yml` with different loopback ports and set `API_HOST_PORT=<port>` in `.env`. `deploy/deploy.sh` uses the override automatically and checks health on that port.

Daily database backups go to `./backups` and are kept for `BACKUP_KEEP_DAYS` (default 14). Every
deploy also dumps the database to `./backups/awcit-pre-migrate-<utc>.sql.gz[.enc]` after the
preflight and before migrations run, and stops before migrating if that dump fails. Set
`BACKUP_OFFSITE_CMD` in `.env` (for example an `rclone copy` or `aws s3 cp` of `"$BACKUP_FILE"`)
to copy each pre-migrate archive off the server; a failing hook stops the deploy too. The deploy
never runs `docker prune` — the previous image is the rollback.

## Retention

Positions are kept 12 months (`RETENTION_MONTHS`), raw packets 14 days. Old monthly partitions are dropped automatically.

## Enabling the workflows

The two workflow files are in `deploy/github-workflows/` because the token used to push this branch cannot create workflows. Move them to `.github/workflows/` (GitHub web UI or a push with `workflow` permission) to turn on CI and deploy-on-merge.

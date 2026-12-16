# The lab

Proves the readiness check against a real container topology, on a machine where the deployment runs,
without touching it.

## What it proves

1. `listenerHealthy` is measured from the API container against the address that actually answers
   (`ingest:5027` for Teltonika, `traccar:5023` for GT06), not against `127.0.0.1`, which inside the API
   container is the API itself.
2. Stopping the gateway makes GT06 `receivable: false` and makes activation fail with a reason a person
   can act on.
3. Starting it again makes it receivable, and activation succeeds - with no restart of the API.

## Isolation

Its own compose project (`awcit-lab`), its own network (`awcit-lab-net`, `internal: true`, so it has no
route to the internet or to any other network on the host), its own database volume (`awcit-lab-db`),
and the two device ports published on loopback only. The production stack, its ports (5027, 5023), its volumes and its slots are not
referenced anywhere in this file.

## Run

```sh
IMAGE=awcit-lab:local docker compose -f deploy/lab/docker-compose.lab.yml -p awcit-lab up -d --wait
```

The API is reached from inside the network, which is the point:

```sh
docker compose -f deploy/lab/docker-compose.lab.yml -p awcit-lab exec -T api \
  node -e "fetch('http://127.0.0.1:4000/api/protocol-activation').then(r=>r.text()).then(console.log)"
```

Sign in first with the seeded admin (`lab-admin@awcit.test`, `LAB_ADMIN_PASSWORD`).

## Clean up

```sh
docker compose -f deploy/lab/docker-compose.lab.yml -p awcit-lab down -v --remove-orphans
docker image rm awcit-lab:local || true
```

`down -v` removes the lab's own volumes. Nothing else on the host is named by this file.

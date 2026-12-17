# The lab

Proves the readiness check against a real container topology, on a machine where the deployment runs,
without touching it.

## What it proves

1. `listenerHealthy` is measured from the API container against the address that actually answers
   (`ingest:5027` for Teltonika, `traccar:5023` for GT06), not against `127.0.0.1`, which inside the API
   container is the API itself.
2. Stopping the gateway makes GT06 `receivable: false` and makes activation fail with a reason a person
   can act on.
3. Starting it again makes it `listenerHealthy: true` and `canActivate: true` while the operator's
   switch is still off, so `receivable` stays `false` until the operator activates it - and activation
   then succeeds, with no restart of the API.
4. A port whose listener answers but that the deployment does not declare in
   `DEVICE_PUBLISHED_PORTS` is `published: false`, `canActivate: false`, and activation is refused with
   "port 5023 is not published by this deployment". An explicitly empty value means nothing is
   published: the compose files use `${VAR-default}`, not `${VAR:-default}`.

## Isolation

Its own compose project (`awcit-lab`), its own network (`awcit-lab-net`, `internal: true`, so it has no
route to the internet or to any other network on the host), its own database volume (`awcit-lab-db`),
and the two device ports published on loopback only, on host ports 25027 and 25023 (the production
stack holds 5027 and 5023 on every interface on this machine, so the lab must not bind those numbers;
inside the lab the listeners are still 5027 and 5023, which is what the probe measures). The production stack, its ports (5027, 5023), its volumes and its slots are not
referenced anywhere in this file.

## Run

```sh
IMAGE=awcit-lab:<sha> docker compose -f deploy/lab/docker-compose.lab.yml -p awcit-lab up -d --wait
```

To see the published gate at work, recreate only the API with nothing declared, then ask again:

```sh
DEVICE_PUBLISHED_PORTS= IMAGE=awcit-lab:<sha> \
  docker compose -f deploy/lab/docker-compose.lab.yml -p awcit-lab up -d --no-deps --force-recreate api
```

Every readiness read then says `published: false` while `listenerHealthy` stays `true`, and a PATCH that
tries to activate answers 400 with the reason.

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

# Rolling back the Traccar gateway

The Traccar stack is separate from AWCIT's own stack: its own compose project (`awcit-traccar`), its
own database container, its own volume, and it publishes exactly one port (5023). AWCIT's ingest on
5027, its API, its web and its database are not part of it, so removing this stack cannot touch them.

## Before any deploy

Record what the host looked like, so the rollback has something to compare against:

    docker ps --format '{{.Names}}\t{{.Image}}\t{{.Status}}' > /root/traccar-rollback-before.txt
    ss -ltn > /root/traccar-ports-before.txt

## Rollback, in order

1. Stop and remove the Traccar stack, keeping the database volume:

       cd /opt/awcit-traccar
       docker compose -p awcit-traccar -f docker-compose.traccar.yml down

   The port closes with the container. Verify:

       ss -ltn | grep ':5023' || echo '5023 closed'

2. Only if the volume must go too (it holds nothing but the decode buffer):

       docker compose -p awcit-traccar -f docker-compose.traccar.yml down -v

   `-v` deletes `traccar-dbdata` and `traccar-logs`. It is not needed for a normal rollback.

3. Verify AWCIT is untouched, which it should be in every case:

       docker ps --format '{{.Names}}\t{{.Image}}\t{{.Status}}' | grep awcit-gps
       ss -ltn | grep ':5027'
       curl -s -o /dev/null -w '%{http_code}\n' https://awcit.tech/api/health

   5027 must still be listening on the same container and image, and the health check must answer 200.
   If either changed, that is not this stack's doing and the AWCIT stack is the thing to look at.

4. If a device was pointed at 5023, point it back at 5027 and confirm it reports again. No Teltonika
   device is ever moved to Traccar by this deployment: its Teltonika listener is switched off.

## What this deployment does not do

- It does not touch `awcit-gps-ingest-1`, `api-*`, `web-*`, `db` or the front proxy.
- It does not open 5028 or publish Traccar's API on the host.
- It does not run migrations against AWCIT's database. Traccar migrates only its own.

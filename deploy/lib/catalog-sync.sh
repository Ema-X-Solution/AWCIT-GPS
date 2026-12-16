#!/usr/bin/env bash
# The protocol catalog is a projection of the registry the image carries, so the release writes it.
#
# Kept in its own file so the failure path can be exercised without a server: the caller passes in the
# image, the compose command and the slot state, and `deploy/test/catalog-sync.test.mjs` runs these
# functions against a fake docker.
#
# The rules this file exists to keep:
#   - a sync that exits 0 with rows still disagreeing is not a success: a second run must find nothing
#     to write and nothing to report;
#   - a failure must never leave the services this release stopped down, and must never assume the
#     previous slot still serves: it is started and asked;
#   - reading a log file that may not exist must never take the restore path down with it. Under
#     `set -euo pipefail` a pipeline whose `sed` cannot open the file fails the whole script, which is
#     how a missing log used to skip the restore entirely.
#
# Expects: NEW (image), COMPOSE (array), ACTIVE (live slot or empty), WINDOW_OPENED (0/1), and the
# functions log() and wait_healthy() from deploy.sh.

CATALOG_SYNC_OUT="${CATALOG_SYNC_OUT:-/tmp/awcit-catalog-sync.out}"
CATALOG_VERIFY_OUT="${CATALOG_VERIFY_OUT:-/tmp/awcit-catalog-verify.out}"
CATALOG_MODELS_OUT="${CATALOG_MODELS_OUT:-/tmp/awcit-device-catalog.out}"

# Run the projections on the new image, then run both again and require clean reports.
#
# Two projections, in this order: the protocol registry, then the published device catalog, which links
# its rows to the protocols the first step just wrote. Without the second step the screen ships against
# whatever the database already held - the six models the registry names by hand - and nothing says so.
catalog_sync() {
  IMAGE="$NEW" "${COMPOSE[@]}" run --rm -T --no-deps --entrypoint sh migrate \
    -lc 'node scripts/db/sync-protocols.mjs --db "$DATABASE_URL" --apply' > "$CATALOG_SYNC_OUT" 2>&1 || return 1
  IMAGE="$NEW" "${COMPOSE[@]}" run --rm -T --no-deps --entrypoint sh migrate \
    -lc 'node scripts/db/import-device-catalog.mjs --db "$DATABASE_URL" --apply' > "$CATALOG_MODELS_OUT" 2>&1 || return 5
  IMAGE="$NEW" "${COMPOSE[@]}" run --rm -T --no-deps --entrypoint sh migrate \
    -lc 'node scripts/db/sync-protocols.mjs --db "$DATABASE_URL"' > "$CATALOG_VERIFY_OUT" 2>&1 || return 2
  grep -q '"drift": 0' "$CATALOG_VERIFY_OUT" || return 3
  grep -q '"written": 0' "$CATALOG_VERIFY_OUT" || return 4
  # The import's own check exits non-zero when the database still disagrees with the published list,
  # so a release cannot call a half-written catalog a success.
  IMAGE="$NEW" "${COMPOSE[@]}" run --rm -T --no-deps --entrypoint sh migrate \
    -lc 'node scripts/db/import-device-catalog.mjs --db "$DATABASE_URL" --check' >> "$CATALOG_MODELS_OUT" 2>&1 || return 6
  return 0
}

# Print a file the release wrote, if it wrote one. A file that is not there is not an error.
show_file() { # path prefix
  local file="$1" prefix="${2:-}"
  [ -f "$file" ] || { log "  ${prefix}(no log: $file was not written)"; return 0; }
  local line
  while IFS= read -r line; do log "  ${prefix}${line}"; done < <(sed -n '1,40p' "$file" 2>/dev/null || true)
  return 0
}

service_running() { # compose service
  [ -n "$("${COMPOSE[@]}" ps -q "$1" 2>/dev/null || true)" ]
}

# Put back what this release stopped, and say whether it came back.
restore_after_failed_release() {
  if [ "${WINDOW_OPENED:-0}" != "1" ]; then
    log "no service was stopped for this release; the live slot kept serving throughout"
    return 0
  fi
  log "restoring the services this release stopped"
  if [ -n "${ACTIVE:-}" ]; then "${COMPOSE[@]}" start "api-$ACTIVE" >/dev/null 2>&1 || true; fi
  "${COMPOSE[@]}" start ingest >/dev/null 2>&1 || true
  local failed=0
  if [ -n "${ACTIVE:-}" ]; then
    # Whether the previous slot can serve the migrated schema is measured, never assumed.
    if wait_healthy "api-$ACTIVE" http://127.0.0.1:4000/api/health; then
      log "api-$ACTIVE answers after the failed release; the catalog was not synced"
    else
      log "ERROR: api-$ACTIVE did not answer after the failed release; the site needs a person"
      failed=1
    fi
  fi
  if service_running ingest; then
    log "ingest is running again"
  else
    log "ERROR: ingest did not come back after the failed release"
    failed=1
  fi
  return "$failed"
}

# The whole step: sync, verify, and on any failure restore what was stopped and stop the release.
run_catalog_sync_or_fail() {
  log "syncing the protocol catalog with $NEW"
  local code=0
  catalog_sync || code=$?
  if [ "$code" != "0" ]; then
    log "the protocol catalog did not sync or did not verify clean (code $code); this release stops here"
    show_file "$CATALOG_SYNC_OUT"
    show_file "$CATALOG_VERIFY_OUT" "verify: "
    restore_after_failed_release || true
    return 1
  fi
  show_file "$CATALOG_VERIFY_OUT" "catalog: "
  show_file "$CATALOG_MODELS_OUT" "models: "
  return 0
}

# Pre-migrate backup, sourced by deploy.sh. Kept in its own file so its failure path can be tested
# without a server, like catalog-sync.sh.
#
# A migration that goes wrong must not mean restoring last night's archive: deploy.sh calls
# pre_migrate_backup after the preflight has passed and before `prisma migrate deploy`, and a
# non-zero return stops the deploy with nothing migrated.
#
# The dump runs in the backup service's image (postgres:16, so pg_dump matches the server and
# openssl exists), writing into the same ./backups volume as the daily archive, with the same
# optional encryption. The file is promoted from a .part name only after every step succeeded and
# the result is non-empty, so a half-written dump never looks like a backup.
#
# Offsite: when BACKUP_OFFSITE_CMD is set (in the environment or in .env), it is run on the host
# after the dump with BACKUP_FILE set to the archive's host path, e.g.
#   BACKUP_OFFSITE_CMD=rclone copy "$BACKUP_FILE" remote:awcit-backups/
#   BACKUP_OFFSITE_CMD=aws s3 cp "$BACKUP_FILE" s3://my-bucket/awcit/
# Its failure also stops the deploy: an operator who configured offsite copies must not get a
# migration whose only pre-migrate copy stayed on the disk that might be the problem.
# Nothing here ever runs `docker prune`: the previous image is the rollback, and pruning is how a
# rollback image disappears exactly when it is needed.

pre_migrate_backup() {
  local stamp out_host
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  log "pre-migrate backup: dumping the database before any migration runs"
  # The container prints the archive path it promoted; everything else it says is kept for the log.
  local container_out
  if ! container_out="$(IMAGE="$NEW" "${COMPOSE[@]}" run --rm -T --no-deps --entrypoint sh backup -c '
    set -eu
    stamp="$1"; keep_days="${BACKUP_KEEP_DAYS:-14}"
    part="/backups/.awcit-pre-migrate-$$.part"
    trap "rm -f \"$part\" \"$part.gz\" \"$part.gz.enc\"" EXIT
    pg_dump -h db -U awcit awcit > "$part"
    gzip -c "$part" > "$part.gz"
    if [ -n "${BACKUP_ENCRYPTION_KEY:-}" ]; then
      command -v openssl >/dev/null 2>&1 || { echo "BACKUP_ENCRYPTION_KEY is set but openssl is missing" >&2; exit 1; }
      openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_ENCRYPTION_KEY -in "$part.gz" -out "$part.gz.enc"
      out="/backups/awcit-pre-migrate-$stamp.sql.gz.enc"
      mv "$part.gz.enc" "$out"
    else
      out="/backups/awcit-pre-migrate-$stamp.sql.gz"
      mv "$part.gz" "$out"
    fi
    [ -s "$out" ] || { echo "pre-migrate backup $out is empty" >&2; rm -f "$out"; exit 1; }
    find /backups -name "awcit-pre-migrate-*" -mtime +"$keep_days" -delete
    echo "$out"
  ' sh "$stamp" 2>&1)"; then
    log "ERROR: pre-migrate backup failed; nothing was migrated"
    printf '%s\n' "$container_out" | while IFS= read -r line; do log "  $line"; done
    return 1
  fi
  local out_container
  out_container="$(printf '%s\n' "$container_out" | tail -n 1)"
  out_host="./backups/$(basename "$out_container")"
  log "pre-migrate backup written: $out_host"

  if [ -n "${BACKUP_OFFSITE_CMD:-}" ]; then
    log "pre-migrate backup: running the offsite hook"
    if ! BACKUP_FILE="$out_host" BACKUP_NAME="$(basename "$out_container")" sh -c "$BACKUP_OFFSITE_CMD"; then
      log "ERROR: the offsite hook (BACKUP_OFFSITE_CMD) failed; nothing was migrated"
      return 1
    fi
    log "pre-migrate backup: offsite hook finished"
  else
    log "pre-migrate backup: BACKUP_OFFSITE_CMD is not set, so the copy stays on this server only"
  fi
  return 0
}

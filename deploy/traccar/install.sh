#!/usr/bin/env bash
# One source of truth for the Traccar stack's files.
#
# The server keeps this stack in its own directory (/opt/awcit-traccar) because it is its own compose
# project with its own .env, its own database volume and its own traccar.xml. The deploy only resets
# /opt/awcit-gps, so a file changed in this repository never reached that directory by itself.
#
# That is not a theory: on 2026-12-22 the server ran an init-protocols.mjs from 2026-12-15. The new
# compose file asked for teltonika:5027, the old script ignored the list and left Teltonika switched
# off, and 5027 had no listener for about two minutes after the port moved. Nothing failed: the init
# printed a line nobody was reading and exited 0.
#
# So the files this repository owns are copied here, explicitly, before `docker compose up`:
#
#   deploy/traccar/install.sh            # copy what differs, backing up what it replaces
#   deploy/traccar/install.sh --check    # report drift and write nothing (exit 2 on any difference)
#
# traccar.xml is deliberately NOT in the list. It holds the Traccar database password, the admin
# password and the forward secret; it is written on the server, and this repository carries only
# `traccar.xml.example`.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TARGET="${TRACCAR_DIR:-/opt/awcit-traccar}"
OWNED=(docker-compose.traccar.yml init-protocols.mjs traccar.xml.example)

check_only=0
case "${1:-}" in
  --check) check_only=1 ;;
  "") ;;
  *) echo "usage: $0 [--check]" >&2; exit 2 ;;
esac

if [ ! -d "$TARGET" ]; then
  echo "no Traccar directory at $TARGET (set TRACCAR_DIR to point somewhere else)" >&2
  exit 2
fi

drift=0
for file in "${OWNED[@]}"; do
  if [ ! -f "$HERE/$file" ]; then
    echo "missing in the repository: deploy/traccar/$file" >&2
    exit 2
  fi
  if cmp -s "$HERE/$file" "$TARGET/$file"; then
    continue
  fi
  if [ "$check_only" = 1 ]; then
    if [ -f "$TARGET/$file" ]; then
      echo "drift: $TARGET/$file differs from deploy/traccar/$file" >&2
    else
      echo "drift: $TARGET/$file does not exist" >&2
    fi
    drift=1
    continue
  fi
  # A replaced file is kept: an operator who edited the server's copy by hand can see what it was.
  if [ -f "$TARGET/$file" ]; then
    backup="$TARGET/$file.bak-$(date -u +%Y%m%dT%H%M%SZ)"
    cp -p "$TARGET/$file" "$backup"
    cp "$HERE/$file" "$TARGET/$file"
    echo "updated $TARGET/$file (previous copy kept at $(basename "$backup"))"
  else
    cp "$HERE/$file" "$TARGET/$file"
    echo "installed $TARGET/$file"
  fi
  cmp -s "$HERE/$file" "$TARGET/$file" || { echo "copy of $file did not take" >&2; exit 1; }
done

if [ "$check_only" = 1 ]; then
  if [ "$drift" = 1 ]; then
    echo "the Traccar directory is not running the repository's files; run deploy/traccar/install.sh" >&2
    exit 2
  fi
  echo "Traccar files in $TARGET match deploy/traccar/"
  exit 0
fi

echo "Traccar files in $TARGET are the repository's; traccar.xml was not touched"

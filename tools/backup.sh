#!/bin/sh
# Author: chsanleo@gmail.com
# Download a full JSON backup (records + photos) from a running Kids Health Log
# and keep only the newest N files.
#
# Usage:   tools/backup.sh [destination-folder]
# Env:     KHL_URL      (default http://localhost:8080)
#          KHL_USER     (default family; only used if KHL_PASSWORD is set)
#          KHL_PASSWORD (empty = no password)
#          KHL_KEEP     (default 30 backups kept)
set -eu

DEST="${1:-./backups}"
URL="${KHL_URL:-http://localhost:8080}"
KEEP="${KHL_KEEP:-30}"
STAMP="$(date +%Y-%m-%d_%H%M%S)"
FILE="$DEST/kids-health-log-$STAMP.json"

mkdir -p "$DEST"

if [ -n "${KHL_PASSWORD:-}" ]; then
  curl --fail --silent --show-error -u "${KHL_USER:-family}:$KHL_PASSWORD" -o "$FILE.part" "$URL/api/export"
else
  curl --fail --silent --show-error -o "$FILE.part" "$URL/api/export"
fi

# Basic sanity check before replacing anything: the file must be a kids-health-log export.
if ! grep -q '"app": "kids-health-log"' "$FILE.part"; then
  echo "ERROR: downloaded file is not a Kids Health Log backup; kept as $FILE.part" >&2
  exit 1
fi
mv "$FILE.part" "$FILE"
echo "Backup written: $FILE ($(wc -c < "$FILE") bytes)"

# Rotation: delete the oldest backups beyond KEEP.
COUNT=$(ls -1 "$DEST"/kids-health-log-*.json 2>/dev/null | wc -l)
if [ "$COUNT" -gt "$KEEP" ]; then
  ls -1 "$DEST"/kids-health-log-*.json | sort | head -n $((COUNT - KEEP)) | while read -r old; do
    rm -f "$old"
    echo "Removed old backup: $old"
  done
fi

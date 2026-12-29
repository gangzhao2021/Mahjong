#!/usr/bin/env bash
# Capture a consistent PostgreSQL snapshot. Publish only complete archives.
set -euo pipefail
umask 077
root=${BACKUP_DIR:-backups}
mkdir -p -- "$root"
temp=$(mktemp -d "$root/.partial.XXXXXXXX")
trap 'rm -f -- "$temp/game.dump" "$temp/sha256"; rmdir -- "$temp" 2>/dev/null || true' EXIT
docker compose exec -T db pg_dump -U mahjong -d mahjong --format=custom --no-owner --no-acl > "$temp/game.dump"
docker compose exec -T db pg_restore --list < "$temp/game.dump" > /dev/null
shasum -a 256 < "$temp/game.dump" | awk '{print $1}' > "$temp/sha256"
target="$root/mahjong-$(date -u +%Y%m%dT%H%M%SZ)-${temp##*.}"
mv -- "$temp" "$target"
printf '%s\n' "$target"

#!/usr/bin/env bash
# Kopja rezervë në server: baza (pg_dump) + bashkëngjitjet. Mban 14 ditë.
#   bash deploy/backup.sh            (cron: 30 2 * * * cd /opt/kontabilist && bash deploy/backup.sh >> /var/log/kontabilist-backup.log 2>&1)
set -euo pipefail
umask 077
cd "$(dirname "$0")"
dir="${BACKUP_DIR:-/var/backups/kontabilist}"; keep="${KEEP_DAYS:-14}"
[[ "$keep" =~ ^[1-9][0-9]*$ ]] || { echo 'KEEP_DAYS duhet të jetë pozitiv' >&2; exit 1; }
mkdir -p "$dir"; chmod 700 "$dir"
stamp="$(date +%Y%m%d-%H%M%S)"
tmp="$(mktemp -d "$dir/.backup.XXXXXXXX")"
trap 'rm -f -- "$tmp/db-$stamp.dump" "$tmp/attachments-$stamp.tar.gz" "$tmp/km-$stamp.sha256"; rmdir -- "$tmp"' EXIT
docker compose exec -T postgres pg_dump -U kontabilist -Fc -Z 6 kontabilist > "$tmp/db-$stamp.dump"
docker compose exec -T postgres pg_restore --list < "$tmp/db-$stamp.dump" > /dev/null
docker compose exec -T api tar czf - -C /data attachments > "$tmp/attachments-$stamp.tar.gz"
tar tzf "$tmp/attachments-$stamp.tar.gz" > /dev/null
(cd "$tmp" && sha256sum "db-$stamp.dump" "attachments-$stamp.tar.gz" > "km-$stamp.sha256")
mv "$tmp/db-$stamp.dump" "$tmp/attachments-$stamp.tar.gz" "$dir/"
# Publish the checksum last so an interrupted pair is never marked complete.
mv "$tmp/km-$stamp.sha256" "$dir/"
find "$dir" -maxdepth 1 -type f -regextype posix-extended \
  -regex '.*/(db-[0-9]{8}-[0-9]{6}\.dump|attachments-[0-9]{8}-[0-9]{6}\.tar\.gz|km-[0-9]{8}-[0-9]{6}\.sha256)' \
  -mtime +"$keep" -delete
echo "Kopja: $dir/db-$stamp.dump ($(du -h "$dir/db-$stamp.dump" | cut -f1))"

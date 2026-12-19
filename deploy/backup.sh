#!/usr/bin/env bash
# Kopja rezervë në server: baza (pg_dump) + bashkëngjitjet. Mban 14 ditë.
#   bash deploy/backup.sh            (cron: 30 2 * * * cd /opt/kontabilist && bash deploy/backup.sh >> /var/log/kontabilist-backup.log 2>&1)
set -euo pipefail
cd "$(dirname "$0")"
dir="${BACKUP_DIR:-/var/backups/kontabilist}"; keep="${KEEP_DAYS:-14}"
mkdir -p "$dir"; chmod 700 "$dir"
stamp="$(date +%Y%m%d-%H%M%S)"
docker compose exec -T postgres pg_dump -U kontabilist -Fc -Z 6 kontabilist > "$dir/db-$stamp.dump.partial"
mv "$dir/db-$stamp.dump.partial" "$dir/db-$stamp.dump"
docker compose exec -T api tar czf - -C /data attachments > "$dir/attachments-$stamp.tar.gz" \
  || echo "Paralajmërim: bashkëngjitjet nuk u kopjuan"
chmod 600 "$dir"/*-"$stamp".*
find "$dir" -maxdepth 1 -type f -mtime +"$keep" -delete
echo "Kopja: $dir/db-$stamp.dump ($(du -h "$dir/db-$stamp.dump" | cut -f1))"

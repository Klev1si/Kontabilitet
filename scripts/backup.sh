#!/usr/bin/env bash
# Kopja rezervë e bazës së të dhënave të Kontabilist.
#
#   scripts/backup.sh                    # me DATABASE_ADMIN_URL nga apps/api/.env
#   BACKUP_DIR=/mnt/backup KEEP_DAYS=60 scripts/backup.sh
#   USE_DOCKER=1 scripts/backup.sh       # pg_dump brenda kontejnerit "postgres" të docker compose
#
# Krijon BACKUP_DIR/kontabilist-VVVVMMDD-OOMMSS.dump (format "custom" i pg_dump, i ngjeshur) dhe skedarin .sha256 pranë tij,
# pastaj fshin kopjet më të vjetra se KEEP_DAYS ditë. Kopja përmban gjithë bazën (të gjitha bizneset).
# KUJDES: çelësat e fiskalizimit dhe sekretet e verifikimit me dy hapa janë të enkriptuar me FISCAL_KEY_SECRET,
# TWO_FACTOR_SECRET (ose JWT_SECRET) nga .env. Ruaji këto veçmas dhe në vend të sigurt: pa to kopja nuk i rikthen.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT/apps/api/.env}"
if [[ -z "${DATABASE_ADMIN_URL:-}" && -f "$ENV_FILE" ]]; then
  DATABASE_ADMIN_URL="$(grep -E '^DATABASE_ADMIN_URL=' "$ENV_FILE" | tail -1 | cut -d= -f2-)"
fi
: "${DATABASE_ADMIN_URL:?Mungon DATABASE_ADMIN_URL (lidhja si pronar i bazës)}"
BACKUP_DIR="${BACKUP_DIR:-$ROOT/backups}"
KEEP_DAYS="${KEEP_DAYS:-30}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
stamp="$(date +%Y%m%d-%H%M%S)"
out="$BACKUP_DIR/kontabilist-$stamp.dump"
tmp="$out.partial"
trap 'rm -f "$tmp"' EXIT

if [[ "${USE_DOCKER:-0}" == "1" ]]; then
  db="${DATABASE_ADMIN_URL##*/}"; db="${db%%\?*}"
  docker compose -f "$ROOT/docker-compose.yml" exec -T postgres pg_dump -U kontabilist -Fc -Z 6 "$db" > "$tmp"
else
  pg_dump --dbname="$DATABASE_ADMIN_URL" -Fc -Z 6 --file="$tmp"
fi

# Kopja e paplotë nuk mbetet me emrin përfundimtar; pg_restore --list kontrollon që skedari lexohet.
pg_restore --list "$tmp" > /dev/null
mv "$tmp" "$out"
chmod 600 "$out"
(cd "$BACKUP_DIR" && sha256sum "$(basename "$out")" > "$(basename "$out").sha256")

find "$BACKUP_DIR" -maxdepth 1 -name 'kontabilist-*.dump*' -type f -mtime +"$KEEP_DAYS" -print -delete | sed 's/^/U fshi kopja e vjetër: /'
echo "Kopja: $out ($(du -h "$out" | cut -f1))"

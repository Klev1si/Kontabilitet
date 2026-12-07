#!/usr/bin/env bash
# Rikthimi i një kopjeje rezervë në një bazë TË RE, pastaj kontrolli i saj (scripts/verify-restore.sql).
#
#   scripts/restore.sh backups/kontabilist-20261207-020000.dump                     # në kontabilist_restore_<data>
#   scripts/restore.sh backups/kontabilist-20261207-020000.dump kontabilist_prova
#   COMPARE_URL=postgres://.../kontabilist scripts/restore.sh <kopja>               # krahason numrin e rreshtave me bazën burim
#
# Nuk prek kurrë bazën ekzistuese: nëse baza e synuar ekziston, ndalet. Për të kaluar aplikacionin te baza e rikthyer,
# ndrysho emrin e bazës në DATABASE_URL dhe DATABASE_ADMIN_URL (apps/api/.env) dhe rinise API-në.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DUMP="${1:?Përdorimi: scripts/restore.sh <kopja.dump> [baza_e_re]}"
TARGET="${2:-kontabilist_restore_$(date +%Y%m%d_%H%M%S)}"
ENV_FILE="${ENV_FILE:-$ROOT/apps/api/.env}"
if [[ -z "${DATABASE_ADMIN_URL:-}" && -f "$ENV_FILE" ]]; then
  DATABASE_ADMIN_URL="$(grep -E '^DATABASE_ADMIN_URL=' "$ENV_FILE" | tail -1 | cut -d= -f2-)"
fi
: "${DATABASE_ADMIN_URL:?Mungon DATABASE_ADMIN_URL (lidhja si pronar i bazës)}"
[[ "$TARGET" =~ ^[a-z_][a-z0-9_]*$ ]] || { echo "Emër i pavlefshëm i bazës: $TARGET" >&2; exit 1; }

if [[ -f "$DUMP.sha256" ]]; then
  (cd "$(dirname "$DUMP")" && sha256sum --quiet -c "$(basename "$DUMP").sha256") || { echo "Kontrolli sha256 dështoi: kopja është dëmtuar" >&2; exit 1; }
  echo "✓ sha256 përputhet"
fi

base="${DATABASE_ADMIN_URL%/*}"
query="${DATABASE_ADMIN_URL#*\?}"; [[ "$query" == "$DATABASE_ADMIN_URL" ]] && query="" || query="?$query"
admin_db="$base/postgres$query"
target_url="$base/$TARGET$query"

if [[ "$(psql "$admin_db" -Atc "select 1 from pg_database where datname = '$TARGET'")" == "1" ]]; then
  echo "Baza $TARGET ekziston; zgjidh një emër tjetër (rikthimi nuk mbishkruan asgjë)" >&2
  exit 1
fi

# Roli i aplikacionit është global (jo pjesë e kopjes së bazës): krijohet nëse mungon, që të drejtat (GRANT) të rikthehen.
psql "$admin_db" -v ON_ERROR_STOP=1 -q <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kontabilist_app') THEN
    CREATE ROLE kontabilist_app LOGIN PASSWORD 'kontabilist_app';
    RAISE NOTICE 'U krijua roli kontabilist_app me fjalëkalimin e paracaktuar: ndryshoje në prodhim';
  END IF;
END \$\$;
SQL
psql "$admin_db" -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE \"$TARGET\""
echo "Duke rikthyer në $TARGET…"
pg_restore --dbname="$target_url" --exit-on-error --no-owner "$DUMP"

echo "Kontrolli i bazës së rikthyer:"
psql "$target_url" -v ON_ERROR_STOP=1 -q -f "$ROOT/scripts/verify-restore.sql"

if [[ -n "${COMPARE_URL:-}" ]]; then
  # Numërimi i saktë (jo statistikat): krahasohen tabelat një nga një
  tables="$(psql "$target_url" -Atc "select tablename from pg_tables where schemaname = 'public' order by 1")"
  diff=0
  for t in $tables; do
    a="$(psql "$COMPARE_URL" -Atc "select count(*) from public.\"$t\"" 2>/dev/null || echo '?')"
    b="$(psql "$target_url" -Atc "select count(*) from public.\"$t\"")"
    if [[ "$a" != "$b" ]]; then echo "  ≠ $t: burimi $a, rikthimi $b"; diff=1; fi
  done
  [[ $diff == 0 ]] && echo "✓ Numri i rreshtave përputhet me bazën burim në të gjitha tabelat" || echo "Kujdes: ka diferenca (normale nëse burimi ka ndryshuar pas kopjes)"
fi
echo "✓ Rikthimi përfundoi: $TARGET"

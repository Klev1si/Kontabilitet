#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${CODESPACES:-}" == true ]] || exit 0
host="${CODESPACE_NAME}-3000.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
export WEB_ORIGIN="https://$host" API_URL=http://127.0.0.1:4000
export DATABASE_ADMIN_URL=postgres://postgres:camera-demo@db:5432/camera
export DATABASE_URL=postgres://kontabilist_app:kontabilist_app@db:5432/camera
export FISCAL_PROVIDER=none ATK_ALLOW_PROD=false REMINDERS_ENABLED=false
export POS_CAMERA_DEMO=1 NEXT_PUBLIC_POS_CAMERA=1
umask 077
if [[ ! -f .devcontainer/.env ]]; then
  node -p "'CAMERA_SECRET=' + require('node:crypto').randomBytes(48).toString('hex')" > .devcontainer/.env
fi
export JWT_SECRET="$(sed -n 's/^CAMERA_SECRET=//p' .devcontainer/.env)"
pnpm_demo() { npx --yes pnpm@10.28.0 "$@"; }
pnpm_demo install --frozen-lockfile
pnpm_demo --filter @kontabilist/api build
(
  cd apps/api
  node dist/db/migrate.js
  node dist/db/seed.js
)
unset DATABASE_ADMIN_URL
(cd apps/api && HOST=127.0.0.1 PORT=4000 exec nohup node dist/main.js) > /tmp/klemora-api.log 2>&1 </dev/null &
unset JWT_SECRET DATABASE_URL
(cd apps/web && exec nohup node_modules/.bin/next dev -p 3000) > /tmp/klemora-web.log 2>&1 </dev/null &
for port in 4000 3000; do
  for attempt in {1..60}; do
    if curl -s -o /dev/null "http://127.0.0.1:$port/"; then break; fi
    if [[ "$attempt" == 60 ]]; then
      echo "Kontrollo /tmp/klemora-api.log dhe /tmp/klemora-web.log"
      exit 1
    fi
    sleep 1
  done
done
echo "Arka demo • $WEB_ORIGIN/login"

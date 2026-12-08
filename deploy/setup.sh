#!/usr/bin/env bash
# Krijon deploy/.env me sekrete të rastësishme. Përdorimi: bash setup.sh demo.shembull.com
#   (pa domen: bash setup.sh "$(curl -s https://api.ipify.org).sslip.io")
set -euo pipefail
cd "$(dirname "$0")"
if [[ -f .env ]]; then echo ".env ekziston tashmë: nuk e mbishkruaj (sekretet e vjetra duhen për të dhënat ekzistuese)."; exit 1; fi
domain="${1:-}"
if [[ -z "$domain" ]]; then read -rp "Domeni (p.sh. kontabilist.shembull.com ose IP.sslip.io): " domain; fi
[[ -n "$domain" ]] || { echo "Mungon domeni"; exit 1; }
secret() { openssl rand -hex 32; }
sed -e "s|^DOMAIN=.*|DOMAIN=$domain|" \
    -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(secret)|" \
    -e "s|^APP_DB_PASSWORD=.*|APP_DB_PASSWORD=$(secret)|" \
    -e "s|^JWT_SECRET=.*|JWT_SECRET=$(secret)|" \
    -e "s|^FISCAL_KEY_SECRET=.*|FISCAL_KEY_SECRET=$(secret)|" \
    -e "s|^TWO_FACTOR_SECRET=.*|TWO_FACTOR_SECRET=$(secret)|" \
    .env.example > .env
chmod 600 .env
echo "U krijua deploy/.env për https://$domain"
echo "Ruaje një kopje të .env jashtë serverit: pa sekretet, kopjet rezervë nuk rikthehen plotësisht."

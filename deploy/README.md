# Kontabilist në një server testimi

Një server Linux me Docker: Postgres, migrimet, API, web dhe Caddy (HTTPS automatik nga Let's Encrypt).
Vetëm portet 80 dhe 443 janë të hapura; baza dhe API-ja shihen vetëm brenda Docker.

```
interneti ──443──▶ Caddy ──▶ web (Next.js) ──/api──▶ API (NestJS) ──▶ Postgres
                                                       ▲
                                     migrate (një herë në çdo nisje, si pronar i bazës)
```

## 1. Serveri

- Ubuntu 24.04, **2 vCPU dhe 4 GB RAM** (ndërtimi i web-it kërkon kujtesë; me 2 GB shto swap, shih më poshtë), 40 GB disk.
  P.sh. Hetzner CX22, DigitalOcean, Contabo, ose një server në Kosovë.
- Një domen (rekord A te IP-ja e serverit), ose pa domen: `IP.sslip.io` (p.sh. `203.0.113.10.sslip.io`) jep HTTPS njësoj.

## 2. Instalimi (një herë)

```bash
ssh root@IP-E-SERVERIT
curl -fsSL https://get.docker.com | sh
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable

git clone https://github.com/Klev1si/Kontabilitet.git /opt/kontabilist   # repo privat: kërkon token ose deploy key
cd /opt/kontabilist
git checkout claude/brave-davinci-2rkpa3                                    # derisa PR #3 të bashkohet me main

bash deploy/setup.sh kontabilist.domeni-yt.com     # ose: bash deploy/setup.sh "$(curl -s https://api.ipify.org).sslip.io"
cd deploy
docker compose up -d --build                       # herën e parë ~5–10 min
docker compose ps                                  # migrate: "exited (0)", të tjerët "running"
```

Hap `https://DOMENI` dhe regjistro zyrën. `setup.sh` krijon `deploy/.env` me sekrete të rastësishme:
**ruaje një kopje jashtë serverit** (p.sh. në menaxherin e fjalëkalimeve). Pa `FISCAL_KEY_SECRET` dhe
`TWO_FACTOR_SECRET` kopjet rezervë nuk i rikthejnë çelësat fiskalë, 2FA dhe tokenët e bankave.

Me 2 GB RAM, para `docker compose up`:
```bash
fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

### Të dhëna demo (opsionale)

```bash
docker compose run --rm migrate node dist/db/seed.js
```

Fjalëkalimi i përdoruesve demo (`demo-kontabilist`) është në README: në server të hapur ndryshoje pas hyrjes,
ose mos e ngarko demon.

## 3. Përditësimi

```bash
cd /opt/kontabilist && git pull && cd deploy && docker compose up -d --build
```

Migrimet e reja ekzekutohen vetë para se të niset API-ja; nëse dështojnë, API-ja e re nuk niset: `docker compose logs migrate`.

## 4. Kopjet rezervë

Për Railway ndiq [udhëzuesin e sigurisë dhe rikthimit](railway-recovery.md).
Komandat më poshtë vlejnë për Docker Compose në Linux. Për kopjet e reja kërko
të tre skedarët me të njëjtën datë. Brenda dosjes së kopjeve ekzekuto
`sha256sum -c km-DATA.sha256` para rikthimit. Arkivi `attachments-DATA.tar.gz`
duhet shpaketuar veçmas në një vëllim bosh te `/data` për të rikthyer edhe dokumentet.

```bash
bash /opt/kontabilist/deploy/backup.sh           # baza + bashkëngjitjet në /var/backups/kontabilist, mban 14 ditë
crontab -e                                       # çdo natë në 02:30:
# 30 2 * * * cd /opt/kontabilist && bash deploy/backup.sh >> /var/log/kontabilist-backup.log 2>&1
```

Kopjoji edhe jashtë serverit (p.sh. `rsync` ose hapësira e ofruesit). Rikthimi i bazës:
```bash
docker compose stop api web
docker compose exec -T postgres pg_restore -U kontabilist -d kontabilist --clean --if-exists < /var/backups/kontabilist/db-DATA.dump
docker compose start api web
```

## 5. Kontrolli

| Çfarë | Komanda |
|---|---|
| Gjendja | `docker compose ps` |
| Regjistrat | `docker compose logs -f api` (ose `web`, `caddy`, `migrate`) |
| Rinisja | `docker compose restart api` |
| Baza | `docker compose exec postgres psql -U kontabilist kontabilist` |

## Shënime

- Fiskalizimi mbetet në **Simulim** derisa ATK ta certifikojë; për prodhim çelësat në AWS KMS (`FISCAL_KEY_STORE=aws-kms`).
- Pa `SMTP_URL` email-et vetëm regjistrohen në aplikacion (Kujtesat → Email-et).
- API-ja lidhet si `kontabilist_app` (RLS) me fjalëkalimin `APP_DB_PASSWORD`; vetëm `migrate` e njeh fjalëkalimin e pronarit të bazës.
- Adresa e vërtetë e klientit (për kyçjet) vjen nga Caddy përmes `TRUST_PROXY`.

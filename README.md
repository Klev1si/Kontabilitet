# Kontabilist

Aplikacion kontabiliteti multi-tenant për zyrat e kontabilitetit dhe bizneset në Kosovë.
Një zyrë menaxhon shumë biznese; çdo biznes ka planin kontabël, regjistrimet dhe raportet e veta,
të ndara në nivel të bazës së të dhënave me PostgreSQL Row-Level Security.

Plani i plotë i projektit (ATK, fiskalizimi, modulet, fazat): https://claude.ai/artifact/4mM3mGakQ9GWrdYNRvQ1z6

## Çfarë ka faza 1 deri tani

- Regjistrimi i zyrës, kyçja (cookie httpOnly, JWT), dalja
- Bizneset me kategori (tregti, restorante, ndërtim, OJQ etj.), NUI, TVSH
- Rolet dhe lejet: pronari/administratori i zyrës, kontabilisti kryesor, kontabilisti, pronari i biznesit, auditori etj.
- Plani kontabël që krijohet automatikisht sipas kategorisë
- Libri kryesor: regjistrime draft dhe të postuara, numërim rendor, storno, mbyllja e periudhës
- Bilanci provues
- Regjistri i auditimit për çdo veprim
- Partnerët (klientët dhe furnitorët) me NUI, adresë dhe kontakt
- Faturat e shitjes dhe blerjes: rreshta me sasi, çmim, zbritje dhe TVSH 18% / 8% / 0%,
  draft → lëshuar → anuluar, pamje për printim/PDF nga shfletuesi

### Faturat dhe libri kryesor

Kur fatura lëshohet, krijohet dhe postohet automatikisht regjistrimi kontabël:

| Fatura | Debi | Kredi |
|---|---|---|
| Shitje | 1200 Klientët (totali) | të hyrat sipas rreshtave (neto), 2200 TVSH e pagueshme |
| Blerje | shpenzimi/stoqet/pajisjet (neto), 1400 TVSH e zbritshme | 2100 Furnitorët (totali) |

- Shitjet marrin numër rendor pa boshllëqe brenda vitit (`2026-0001`) vetëm kur lëshohen; draftet nuk kanë numër.
- Blerjet ruajnë numrin e faturës së furnitorit; i njëjti numër nga i njëjti furnitor refuzohet.
- Biznesi pa TVSH lëshon shitje vetëm me 0%, dhe TVSH-ja e blerjeve i shtohet kostos (nuk zbritet).
- TVSH llogaritet për çdo rresht dhe rrumbullakohet në cent (gjysma lart); totali është shuma e rreshtave.
- Fatura e lëshuar nuk ndryshohet as fshihet. Anulimi bën storno në librin kryesor dhe fatura mbetet në arkiv.
  Regjistrimi i një fature nuk stornohet veçmas nga faqja e regjistrimeve.
- Këto rregulla zbatohen edhe nga baza (`drizzle/0003_invoice_rules.sql`).

### TVSH

Faqja **TVSH** jep për çdo muaj librin e shitjeve, librin e blerjeve dhe përmbledhjen e deklaratës:

- Baza dhe TVSH sipas normës (18% / 8% / 0%), TVSH dalëse − TVSH hyrëse = për pagesë ose tepricë që bartet,
  me afatin (data 20 e muajit pasues).
- Fatura hyn në muajin e lëshimit. Fatura e anuluar del me minus në muajin e anulimit (data e stornos),
  kështu muajt e deklaruar nuk ndryshojnë.
- Kontrolli me librin kryesor: lëvizja e 2200 dhe 1400 krahasohet me librat. Diferenca tregon TVSH të regjistruar
  me dorë pa dokument që duhet kontrolluar para deklarimit.
- TVSH e importit: hyn nga deklaratat doganore (shih më poshtë) në librin e blerjeve, me rresht të veçantë në përmbledhje.
- Eksport CSV për Excel (`;`, presje dhjetore, UTF-8). Kolonat janë ato të zakonshme të librave dhe duhen krahasuar
  me shabllonin aktual të ATK-së para ngarkimit në EDI.

### Importi (deklaratat doganore)

Fatura e furnitorit të huaj regjistrohet si blerje me TVSH 0%. TVSH paguhet në doganë dhe zbritet në muajin e
deklaratës, prandaj deklarata doganore (DUD) regjistrohet veçmas te faqja **Importi**:

| Debi | Kredi |
|---|---|
| 1400 TVSH e zbritshme (TVSH e importit), stoqet/kosto (dogana + akciza) | 2150 Detyrimet ndaj doganës, ose banka/arka |

- TVSH kontrollohet ndaj bazës × normës; lejohet diferencë deri në 1 € (dogana rrumbullakon për artikull).
- Numri i deklaratës nuk regjistrohet dy herë. Deklarata nuk ndryshohet; anulimi bën storno dhe del me minus
  në muajin e anulimit.
- Biznesi pa TVSH: TVSH e importit hyn në kosto.
- Migrimi `0005` shton llogarinë 2150 edhe te bizneset ekzistuese.

Rregullat kryesore zbatohen edhe nga baza, jo vetëm nga kodi:
debi = kredi, regjistrimi i postuar nuk ndryshohet, periudha e mbyllur nuk pranon postime,
dhe një biznes nuk sheh asnjëherë të dhënat e një tjetri.

## Struktura

```
apps/
  api/   NestJS + Drizzle ORM + PostgreSQL (port 4000)
    drizzle/   migrimet SQL (0001 = RLS dhe rregullat e librit kryesor)
    src/       auth, businesses, ledger, invoices, customs, vat, db
    test/      teste end-to-end kundër PostgreSQL
  web/   Next.js + Tailwind (port 3000); /api/* përcillet te API
```

## Si ta nisësh lokalisht

Kërkesat: Node.js 22+, pnpm 10+, Docker (ose PostgreSQL 16 lokal).

```bash
pnpm install
pnpm db:up                      # PostgreSQL dhe Redis në Docker
cp apps/api/.env.example apps/api/.env
pnpm db:migrate                 # krijon tabelat, RLS, rolet dhe kategoritë
pnpm dev                        # API në :4000, web në :3000
```

Hap http://localhost:3000/register, krijo zyrën, pastaj shto biznesin e parë.

## Testet

```bash
pnpm --filter @kontabilist/api test
```

Testet krijojnë bazën `kontabilist_test` nga e para dhe kontrollojnë: kyçjen, krijimin e biznesit,
balancimin, llogaritë e grupit, storno, mbylljen e periudhës, ndarjen mes zyrave (RLS) dhe lejet e roleve,
si dhe faturat (totalet me TVSH, numërimin, regjistrimet kontabël, anulimin, pandryshueshmërinë)
dhe TVSH-në (librat mujorë, anulimet në muaj tjetër, kontrolli me librin kryesor, CSV).

## Shënime

- API lidhet si rol pa privilegje (`kontabilist_app`), kështu RLS zbatohet gjithmonë.
  Migrimet ekzekutohen si pronar i bazës (`DATABASE_ADMIN_URL`).
- Në prodhim ndrysho fjalëkalimin e `kontabilist_app` dhe `JWT_SECRET`.
- Plani kontabël në `apps/api/src/ledger/chart-template.ts` është pikënisje dhe duhet rishikuar nga një kontabilist.
- API e kërkon TypeScript 6 sepse Nest CLI ende nuk punon me TypeScript 7.

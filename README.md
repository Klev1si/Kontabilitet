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
- Partnerët (klientët dhe furnitorët)
- Faturat e shitjes dhe të blerjes me TVSH (18%, 8%, 0%): draft, lëshim me numër rendor pa boshllëqe,
  postim automatik në libër, anulim me storno, printim
- Faturat kreditore (korrigjuese): seri e veçantë `KR-2026-00001`, ulin mbetjen e faturës dhe TVSH-në e periudhës
- Pagesat: arkëtimet nga klientët dhe pagesat te furnitorët, të lidhura me fatura; pjesa e pashpërndarë mbetet avans
- Raporti i TVSH-së: libri i shitjeve dhe i blerjeve sipas normës, TVSH për pagesë ose për t'u kthyer
- Librat e shitjes dhe të blerjes: një rresht për çdo faturë (baza dhe TVSH 18%/8%/0%), kreditoret me minus, eksport CSV dhe printim
- Pasqyra e të ardhurave (fitimi/humbja) dhe bilanci (asetet = detyrimet + kapitali, me fitimin e vitit të ndarë)
- Mbyllja e muajit në web: gjendja e 12 muajve, draftet që bllokojnë, paralajmërime për faturat draft dhe pa fiskalizuar, rihapja (leja `period.reopen`)
- Fiskalizimi përmes një SEF-i të certifikuar (adapter `FiscalProvider`; asnjë SEF i lidhur ende)

Rregullat kryesore zbatohen edhe nga baza, jo vetëm nga kodi:
debi = kredi, regjistrimi i postuar nuk ndryshohet, periudha e mbyllur nuk pranon postime,
dhe një biznes nuk sheh asnjëherë të dhënat e një tjetri.
Për faturat: fatura e lëshuar nuk ndryshohet, numri i shitjes jepet nga baza, totalet duhet të përputhen me rreshtat
dhe TVSH-në, dhe fatura e fiskalizuar nuk anulohet.

### Si postohen faturat

| Fatura | Debi | Kredi |
| --- | --- | --- |
| Shitje | 1200 Klientët (bruto) | 4xxx Të hyrat (neto), 2200 TVSH e pagueshme |
| Blerje | 5xxx/1xxx (neto), 1400 TVSH e zbritshme | 2100 Furnitorët (bruto) |
| Faturë kreditore | në drejtim të kundërt me faturën origjinale | |
| Arkëtim | 1100 Arka / 1110 Banka | 1200 Klientët |
| Pagesë te furnitori | 2100 Furnitorët | 1100 Arka / 1110 Banka |

Biznesi pa TVSH shet vetëm me 0% dhe TVSH-në e blerjeve e shton te kostoja.

### Fiskalizimi

`FISCAL_PROVIDER` zgjedh adapterin: `none` (parazgjedhje, faturat që kërkojnë fiskalizim mbeten "Në pritje")
ose `mock` (vetëm zhvillim dhe teste). Fiskalizimi provohet pas lëshimit, jashtë transaksionit; nëse SEF-i dështon,
fatura mbetet e lëshuar dhe provohet sërish me "Fiskalizo". Adapteri për SEF-in e zgjedhur shtohet në `apps/api/src/fiscal/`.

## Struktura

```
apps/
  api/   NestJS + Drizzle ORM + PostgreSQL (port 4000)
    drizzle/   migrimet SQL (0001 = RLS dhe rregullat e librit kryesor)
    src/       auth, businesses, ledger, invoices, payments, fiscal, db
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
pnpm db:seed                    # (opsionale) të dhëna demo
pnpm dev                        # API në :4000, web në :3000
```

Me të dhënat demo: hap http://localhost:3000/login dhe kyçu me `demo@kontabilist.ks` / `demo-kontabilist`.
Pa to: hap http://localhost:3000/register, krijo zyrën, pastaj shto biznesin e parë.

Nëse porti 5432 është i zënë, vendos `DB_PORT=5433` në një skedar `.env` në rrënjë të projektit dhe ndrysho
`5432` në `5433` te të dyja adresat në `apps/api/.env`.

## Testet

```bash
pnpm --filter @kontabilist/api test
```

Testet krijojnë bazën `kontabilist_test` nga e para dhe kontrollojnë: kyçjen, krijimin e biznesit,
balancimin, llogaritë e grupit, storno, mbylljen e periudhës, ndarjen mes zyrave (RLS) dhe lejet e roleve.

## Shënime

- API lidhet si rol pa privilegje (`kontabilist_app`), kështu RLS zbatohet gjithmonë.
  Migrimet ekzekutohen si pronar i bazës (`DATABASE_ADMIN_URL`).
- Në prodhim ndrysho fjalëkalimin e `kontabilist_app` dhe `JWT_SECRET`.
- Plani kontabël në `apps/api/src/ledger/chart-template.ts` është pikënisje dhe duhet rishikuar nga një kontabilist.
- API e kërkon TypeScript 6 sepse Nest CLI ende nuk punon me TypeScript 7.

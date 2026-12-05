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

Rregullat kryesore zbatohen edhe nga baza, jo vetëm nga kodi:
debi = kredi, regjistrimi i postuar nuk ndryshohet, periudha e mbyllur nuk pranon postime,
dhe një biznes nuk sheh asnjëherë të dhënat e një tjetri.

## Struktura

```
apps/
  api/   NestJS + Drizzle ORM + PostgreSQL (port 4000)
    drizzle/   migrimet SQL (0001 = RLS dhe rregullat e librit kryesor)
    src/       auth, businesses, ledger, db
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
balancimin, llogaritë e grupit, storno, mbylljen e periudhës, ndarjen mes zyrave (RLS) dhe lejet e roleve.

## Shënime

- API lidhet si rol pa privilegje (`kontabilist_app`), kështu RLS zbatohet gjithmonë.
  Migrimet ekzekutohen si pronar i bazës (`DATABASE_ADMIN_URL`).
- Në prodhim ndrysho fjalëkalimin e `kontabilist_app` dhe `JWT_SECRET`.
- Plani kontabël në `apps/api/src/ledger/chart-template.ts` është pikënisje dhe duhet rishikuar nga një kontabilist.
- API e kërkon TypeScript 6 sepse Nest CLI ende nuk punon me TypeScript 7.

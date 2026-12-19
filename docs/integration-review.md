# Kontrolli i bashkimit të KM Kontabiliteti

Versioni lokal 6632ad0 bashkon 73d0a1f dhe 8015eea. Krahasimi me GitHub përfshin ndryshimet deri te 4323862.

## Funksionet që duhen krahasuar para bashkimit në main

| Fusha | Versioni i bashkuar | Kontrolli i nevojshëm |
| --- | --- | --- |
| Faturat dhe fiskalizimi | Arka lëshon kuponë dhe raporti kontrollon nënshkrimet sipas pajisjes. | Rrjedha e vjetër e fiskalizimit nga fatura nuk ka më endpoint-in e vet. Verifiko lidhjen faturë–kupon, anulimin dhe kthimin pa postim të dyfishtë. |
| Pagesat | Banka dhe arka shpërndajnë pagesat te faturat. Faqja e pagesave i bashkon këto shpërndarje. | Provo avansin e pashpërndarë, shpërndarjen e mëvonshme dhe anulimin kundrejt versionit të vjetër. |
| Pagat, stoku dhe banka | Modulet përkatëse janë payroll, inventory dhe bank. | Krahaso rezultatet me testet e ndryshimeve #17, #18 dhe #19. Mos krijo tabela paralele për të njëjtin regjistrim. |
| Librat e TVSH-së | Eksporti aktual përdor apps/api/src/vat/edi.ts. | Përshtat shabllonet XLSX të #20 dhe krahaso kolonat, formulat dhe totalet e skedarëve. |
| Biznesi individual | Ekzistojnë parapagimet dhe deklarata vjetore. | Moduli i veçantë owner-tax i #21 mungon. Krahaso TAP, kontributet dhe PD para integrimit. |

## Databaza

Historitë e migrimeve ndryshojnë nga 0002. Në degën e bashkuar 0063 shton zinxhirin e auditimit. Në GitHub, 0013–0020 përdorin numra që janë zënë nga module të tjera në degën e bashkuar. Mos i zbato të dy ditarët në të njëjtën bazë. Provo përshtatjet në një bazë testimi, kontrollo postimet e dyfishta dhe krahaso bilancin provues.

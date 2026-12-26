# Faza 8 – Menaxhimi i klientëve

Te **Shitjet → Klientët CRM**, përdoruesi që menaxhon partnerët mund të shtojë kontakte dhe të lidhë klientët e biznesit.

1. Shto një klient potencial. Ruaj kontaktin dhe fazën e tij. Cakto një segment, p.sh. Shumicë, për ta filtruar në listë.
2. Regjistro një telefonatë, takim, email ose shënim. Shëno aktivitetin si të përfunduar për historikun ose lëre të hapur për agjendën. Ora i referohet Kosovës.
3. Për delegim, cakto rolin **Agjent shitjesh** te përdoruesit e biznesit. Agjenti sheh kontaktin për detyrat e veta dhe mund të ruajë rezultatin një herë. Administratori sheh agjendën e biznesit.
4. Kur kontakti bëhet klient, zgjidh një partner ekzistues ose krijo një me të dhënat e ruajtura. Lidhja ruan historikun. Më pas ndrysho kontaktin te Partnerët.
5. Ofertat e lëshuara nga dokumentet komerciale shfaqen sipas partnerit. Ruaj fazën dhe datën e rikontaktimit. Pas konvertimit ose anulimit, statusi merret nga dokumenti.
6. Regjistro numrin, titullin, afatet e kontratës dhe sa ditë përpara dëshiron kujtesën. Për rinovim mbyll regjistrimin e vjetër dhe shto të riun me referencë të re. Kujtesat për oferta dhe kontrata shfaqen kur hap ose rifreskon CRM-në. Emaili regjistrohet si aktivitet pa dërgim automatik.

## Kartela dhe zbritja

Numri identifikon një klient brenda biznesit. Ndryshimi i numrit ruan datën fillestare të aktivizimit. Te formulari i shitjes, pasi të shtosh artikujt, kliko **Apliko zbritjen personale**. Përqindja zëvendëson zbritjet e rreshtave aktualë pas konfirmimit. Rreshtat e rinj kërkojnë riaplikim.

Për çdo faturë shitjeje të lëshuar nga aktivizimi i kartelës, mblidhen arkëtimet e lidhura në arkë dhe bankë. Çdo euro e plotë për faturë jep një pikë. Për shembull, dy pagesa prej 10,80 € dhe 12,80 € për të njëjtën faturë japin 23 pikë gjithsej. Shlyerja me notë krediti nuk shton pikë. Anulimi i pagesës mund ta ulë bilancin edhe nën zero nëse pikët janë përdorur.

Regjistro përdorimin me referencë unike për biznesin. Regjistri i pikëve nuk gjeneron pagesë ose zbritje monetare dhe nuk ndikon automatikisht në POS fiskal.

## Verifikimi

Migrimi 0094 shton pesë tabela me izolim sipas biznesit. Testet e integrimit janë te `apps/api/test/crm.e2e.ts` dhe kërkojnë bazë testimi të izoluar. `deploy/check-crm.cjs` provon ndërfaqen në Chrome me përgjigje të simuluara dhe adresën lokale `SEF_URL`.

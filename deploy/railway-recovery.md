# Siguria dhe kopjet rezervë në Railway

## Kufizo regjistrimin

1. Verifiko hyrjen me llogarinë e pronarit. Aktivizo verifikimin me dy hapa dhe ruaj kodet e rikuperimit në një vend të sigurt jashtë aplikacionit.
2. Pasi të publikohet versioni i ri, vendos `PUBLIC_REGISTRATION_ENABLED=false` te **API → Variables** dhe apliko ndryshimin. Pa këtë variabël regjistrimi mbetet i hapur. Për ta rihapur përdor `true`.
3. Kontrollo `/register` dhe hyr me llogarinë ekzistuese. Ftesat e autorizuara vazhdojnë të funksionojnë. Publiko API-në para ndërfaqes kur i përditëson veçmas.

## Aktivizo kopjet në të dy shërbimet

1. Konfirmo që PostgreSQL ka vëllim të përhershëm dhe API ka vëllim në `/data` ku ruhen skedarët në `/data/attachments`. Nëse skedarët ndodhen në disk të përkohshëm, siguro një kopje para montimit ose ripublikimit.
2. Te **Backups** për secilin shërbim kontrollo koston dhe oraret. Rekomandohen **Daily** dhe **Weekly**. Krijo kopjen e parë manualisht për secilin dhe kontrollo që të dyja përfunduan. Verifiko edhe ekzekutimin e parë të planifikuar.
3. Gjatë kopjes manuale ndalo përkohësisht ngarkimet dhe fshirjet. Dy vëllimet kopjohen veçmas. Shëno orën e secilës kopje dhe numrin e pritur të bizneseve, faturave dhe dokumenteve.
4. Ruaj veçmas në një menaxher fjalëkalimesh çelësat e enkriptimit të aplikacionit, përfshirë `TWO_FACTOR_SECRET` dhe `FISCAL_KEY_SECRET` kur përdoren. Mbaj edhe kopje të enkriptuara jashtë projektit.

[Dokumentacioni i Railway për kopjet dhe rikthimin](https://docs.railway.com/volumes/backups)

## Provo rikthimin

Përdor një mjedis prove të izoluar me të dhëna sintetike dhe kopje të krijuara aty.
Rikthimi në Railway ndryshon vëllimin aktiv të shërbimit. Mos e provo në prodhim.
Rikthe të dy vëllimet nga e njëjta periudhë. Në imazhin e API-së, përdor një proces të përkohshëm me vëllimin e rikthyer dhe me `RESTORE_DATABASE_URL` që tregon vetëm te baza e provës.
Roli duhet të lexojë të gjitha rreshtat pa kufizim RLS. Mos ia jep këtë rol API-së së zakonshme.

```sh
node /app/verify-restore.cjs
```

Kontrolli vetëm lexon. Krahason madhësinë dhe SHA-256 të dokumenteve të klientëve dhe bashkëngjitjeve aktive me bazën. Referencat identike numërohen një herë. Kërko kod daljeje 0, `invalid=0` dhe `unreadable=0`. Krahaso edhe `users`, `businesses`, `invoices` dhe `checked` me numrat e pritur. Një rezultat me zero dokumente nuk provon rikthimin nëse pritej të kishte skedarë.
Provo kyçjen, hap një faturë dhe shkarko një dokument. Kontrolli nuk verifikon saktësinë tatimore ose oraret e Railway.

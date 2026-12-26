# Klemora

Ky version përdor një bazë të vetme për faturat, arkën, bankën, inventarin, pagat dhe fiskalizimin.
Për instalim të ri përdor një bazë bosh. Skema e vjetër me 13 migrime nuk është e përputhshme.
Pas migrimeve, regjistro zyrën te /register. Të dhënat demo janë fakultative.

- Banka & Arka → Pagesat e faturave tregon shpërndarjet e pagesave sipas faturës.
- Shitjet → Fiskalizimi → Raporti i kontrollit verifikon nënshkrimet e pajisjeve sipas mjedisit dhe zinxhirin e auditimit sipas biznesit.
- FISCAL_PROVIDER=none bllokon dërgimin e jashtëm. Prodhimi kërkon edhe ATK_ALLOW_PROD=true.
- Testet rikrijojnë kontabilist_test. TEST_DATABASE_ADMIN_URL duhet të tregojë instancën e testeve.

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
- Periudhat: mbyllja dhe rihapja e muajve, mbyllja e vitit (rezultati në 3200)
- Raportet: bilanci i gjendjes, pasqyra e të ardhurave, bilanci provues, kartela e llogarisë dhe e partnerit,
  mosha e borxheve
- Regjistri i auditimit për çdo veprim
- Partnerët (klientët dhe furnitorët) me NUI, adresë dhe kontakt
- Faturat e shitjes dhe blerjes: rreshta me sasi, çmim, zbritje dhe TVSH 18% / 8% / 0%,
  draft → lëshuar → anuluar, pamje për printim/PDF nga shfletuesi
- Librat e TVSH-së dhe përmbledhja mujore, TVSH e importit nga deklaratat doganore
- Banka: importi i ekstrakteve (CSV, CAMT.053), përputhja me faturat dhe statusi i pagesës
- Gjendja fillestare: saldot e llogarive dhe faturat e papaguara nga para fillimit
- Arka: mandatet e arkëtimit dhe të pagesës, pagesa e faturave me para në dorë, libri i arkës
- Fiskalizimi (ATK): pajisjet POS, kuponët fiskalë me QR, dërgimi te ATK, anulimi, kthimet (kupon kthimi), raporti ditor
- Pagat: punonjësit, listëpagesa mujore me pension dhe tatim në paga, fletëpagesat, deklarata mujore (CSV)
- Paneli: afatet (TVSH, pagat), detyrat në pritje, shifrat e muajit dhe vitit, grafiku 12-mujor, borxhet; paneli i zyrës për të gjitha bizneset
- Kujtesat me email: klientëve për faturat e papaguara (automatike sipas hapave ose me dorë) dhe njoftimet për afatet
- Inventari: artikujt, magazinat, kosto mesatare, hyrje/dalje/transferim/inventarizim, lidhja me faturat dhe kuponët
- Asetet fikse: regjistri, amortizimi linear mujor, nxjerrja nga përdorimi, amortizimi tatimor sipas kategorive
- Eksporti i raporteve në Excel (.xlsx) dhe PDF
- Verifikimi me dy hapa (kod nga aplikacioni në telefon, kode rezervë) dhe kërkesa e zyrës që ta kenë të gjithë anëtarët
- Kufiri 2.000 € për pagesat me para në dorë me partnerët (Vendimi Nr. 19/2026), në arkë dhe në kuponin fiskal
- Tatimi në burim: mbajtja te fatura e blerjes (qiraja, interesi, të drejtat pronësore, fermerët, jorezidentët etj.),
  deklarata mujore (WR) dhe lista vjetore e marrësve, me CSV dhe afat në panel
- Parapagimet tremujore të tatimit në të ardhura: regjimi i vitit (TAK 10%, TAP, 3% / 9% e qarkullimit, i liruar),
  kësti sipas vitit të kaluar (110% / 4) ose sipas fitimit të vërtetë, deklarimi Dt 1510 / Kr 2400, afati në panel
- Deklarata vjetore e tatimit në të ardhura: fitimi në libër, rregullimet (gjobat, përfaqësimi mbi 1%, amortizimi tatimor),
  humbjet e bartura deri në 4 vjet, tatimi, këstet, për pagesë ose tepricë; dorëzimi Dt 5800 / Kr 1510 / Kr 2400, printim
- Blloku rezervë i kuponëve: blloqet e vulosura nga ATK-ja, ndërprerjet e arkës me afatet (48 orë / 5 ditë), regjistrimi i
  kuponit të letrës si kupon fiskal me kohën origjinale dhe kuponët e prishur, pa vrima në numra
- Arka pa lidhje: kur serveri nuk arrihet, arka vazhdon; shitjet ruhen në shfletues me kohën e tyre, blerësi merr kupon
  të përkohshëm dhe kuponi fiskal lëshohet vetë kur kthehet lidhja, pa dyfishime
- Kthimet: nota krediti për faturën e shitjes (te blerësi), nota e furnitorit për faturën e blerjes dhe kuponi i kthimit në arkën fiskale, me TVSH, magazinë dhe kthim parash
- Të dhënat e biznesit: emri, forma juridike, NUI, numri fiskal dhe i TVSH-së, adresa, statusi i TVSH-së me datën e regjistrimit
- TVSH: furnizimet e liruara të ndara nga 0%, TVSH e blerjeve e pazbritshme për rresht, teprica që bartet në muajin pasues
- Deklaratat e dorëzuara (TVSH, tatimi në burim, pagat): shënohen me datën dhe numrin nga EDI; paneli i quan afatet të kryera vetëm pas tyre
- Kopjet rezervë të bazës me skript, me rikthim në bazë të re dhe kontroll të saj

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
- **0% dhe të liruara**: te rreshti i faturës fusha TVSH ka *0%* (furnizim me normë zero, me të drejtë zbritjeje, p.sh. eksporti)
  dhe *Liruar* (furnizim i liruar, pa të drejtë zbritjeje). Librat dhe përmbledhja i kanë në kolona të veçanta; te arka
  fiskale kodet C (0%) dhe A (i liruar) ndahen njësoj.
- **TVSH e pazbritshme**: te fatura e blerjes zgjidh *18% pa zbritje* ose *8% pa zbritje* për rreshtat, TVSH e të cilëve
  nuk zbritet (p.sh. sipas ligjit për disa shpenzime përfaqësimi ose vetura; vendos kontabilisti). TVSH e rreshtit shkon në
  koston e tij, jo në 1400; libri i blerjeve e tregon veç ("pa zbritje") dhe ajo nuk hyn në TVSH-në e zbritshme. Nota e
  furnitorit ndjek rreshtin e faturës. Biznesi jashtë TVSH-së (ose para datës së regjistrimit) i ka të gjitha blerjet pa zbritje:
  kjo vendoset në lëshim dhe ruhet në rresht, kështu ndryshimi i mëvonshëm i statusit nuk i ndryshon muajt e kaluar.
- **Teprica që bartet**: TVSH për pagesë = dalëse − e zbritshme − teprica e muajit të kaluar. Teprica merret nga deklarata
  e dorëzuar e muajit të kaluar (shih *Deklaratat e dorëzuara*); pa të, llogaritet nga librat muaj pas muaji nga deklarata e
  fundit e dorëzuar, ose nga muaji i parë me lëvizje. Kur te deklarata kërkohet rimbursimi, teprica nuk bartet.
  Teprica nga programi i vjetër: shëno deklaratën e muajit para fillimit në aplikacion me shifrat e saj (shuma 0, teprica X)
  me `POST /businesses/:id/declarations` duke dhënë `amount` dhe `carriedOut`.
- Eksport CSV për Excel (`;`, presje dhjetore, UTF-8). Kolonat janë ato të zakonshme të librave dhe duhen krahasuar
  me shabllonin aktual të ATK-së para ngarkimit në EDI.

#### Skedarët për EDI

Te faqja **TVSH**, paneli **Skedarët për EDI** përgatit për muajin librin e shitjes, librin e blerjes dhe formularin TV
sipas udhëzuesve të ATK-së (kolonat e kutive [10]–[65] me numrin e kutisë në kokë):

- **Libri i shitjes / Libri i blerjes**: një rresht për çdo dokument (faturë, notë krediti, deklaratë doganore) dhe një
  rresht ditor për kuponët fiskalë. Shkarkohet si Excel ose CSV (`GET /businesses/:id/vat/edi/book?book=sales|purchases&format=xlsx|csv`).
- **NUI-të e veçanta** sipas ATK-së: `1` shitje me pakicë (kuponët), `2` blerës pa NUI, `3` blerës i huaj, `8` import,
  `11` blerje nga fermerët (nuk prodhohet automatikisht), `0` libër bosh (një rresht me zero kur s'ka dokumente).
- **Nota krediti** del me minus në librin tjetër (nota e shitjes ul TVSH-në e shitjes si rregullim te libri i blerjes,
  sipas udhëzuesit), blerjet e aseteve (llogaritë 16xx) shkojnë te kolonat e investimeve, shitjet 0% te partneri i huaj
  shkojnë te [11] eksporti i mallrave (artikull ose llogari 41xx) ose te [10a] shërbimet jashtë Kosovës.
- **Partneri** ka tani shtetin (`XK` i parazgjedhur); pa NUI vendosim `3` për të huajt dhe `2` për të tjerët, me paralajmërim.
- **Formulari TV** (kutitë 9–72) llogaritet nga librat, me TVSH-në = baza × norma; shifra kontrollohet ndaj përmbledhjes
  së TVSH-së dhe paralajmëron kur dallon më shumë se 0,05 €. Eksport: `GET /businesses/:id/exports/vat-form`.
- **Kujdes**: koka e saktë e skedarit që pranon EDI dhe vlerat negative duhen provuar me ngarkim test. Kutitë [10b], [20],
  [24], [28], [51], [57], [61], [65] (p.sh. ngarkesa e kundërt, borxhet e këqija) nuk plotësohen automatikisht; nëse i keni,
  shtojini me dorë në EDI. Skedarët e pagave dhe të tatimit në burim mbeten si më parë dhe gjithashtu duhen provuar.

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

### Banka

Faqja **Banka** mban llogaritë bankare, importon ekstraktet dhe lidh çdo lëvizje me faturat ose me një llogari.

- Llogaria e parë bankare lidhet me 1110; të tjerat marrin 1111, 1112, … që saldot të ndahen për çdo bankë.
- Importi: CSV nga çdo e-banking (ndarësi, formati i datës, presja dhjetore dhe kolonat gjenden vetë nga koka e skedarit
  dhe mund të ndryshohen në parapamje; shuma me shenjë ose kolona debi/kredi) ose XML CAMT.053 (ISO 20022, vetëm hyrjet BOOK) ose MT940 (SWIFT, kontrollohet saldo fillestare + lëvizjet = saldo përfundimtare).
  Skedarët në Windows-1250 lexohen saktë.
- Çdo rresht ka gjurmë, kështu që i njëjti ekstrakt ose ekstraktet që mbivendosen nuk importohen dy herë,
  ndërsa dy tarifa identike në të njëjtën ditë mbeten dy. CAMT.053/MT940 me IBAN tjetër nga llogaria refuzohet.
- Sugjerimet: shuma e mbetur, numri i faturës në përshkrim, NUI ose emri i partnerit. Një pagesë që mbyll disa fatura
  të të njëjtit partner sugjerohet si grup.

| Lëvizja | Debi | Kredi |
|---|---|---|
| Hyrje | banka (11xx) | 1200 Klientët për faturat e shitjes, ose llogaria e zgjedhur |
| Dalje | 2100 Furnitorët për faturat e blerjes, ose llogaria e zgjedhur (5600 tarifat, 2150 dogana, 2200 TVSH, pagat…) | banka (11xx) |

- Pagesat e pjesshme dhe një pagesë për disa fatura lejohen; fatura nuk paguhet më shumë se totali.
  Lista dhe fatura tregojnë **Paguar / Pjesërisht / E papaguar** dhe sa mbetet.
- Heqja e përputhjes bën storno dhe e kthen transaksionin për t'u përputhur sërish. Regjistrimi bankar nuk stornohet
  nga faqja e regjistrimeve, dhe fatura me pagesa nuk anulohet pa hequr më parë pagesën.
- Transaksioni që nuk regjistrohet (p.sh. transfer mes dy llogarive tona, i regjistruar te tjetra) shpërfillet me arsye.
- Të dhënat nga banka (data, shuma, përshkrimi) nuk ndryshohen as nga baza (`drizzle/0007_bank_rules.sql`).

### Arka

Faqja **Arka** mban arkat dhe mandatet:

- Arka e parë lidhet me 1100 Paraja në arkë; të tjerat me 1101–1109 ("Arka · emri"). Bankat nuk mund të përdorin 110x.
- **Mandat arkëtimi** (`MA-2026-0001`) dhe **mandat pagese** (`MP-2026-0001`), me numër rendor për çdo arkë dhe vit nga baza.
  Postohen menjëherë dhe printohen me nënshkrimet (dorëzoi/mori, arkëtari).
- Mandati paguan fatura (edhe pjesërisht ose disa njëherësh; partneri merret nga fatura) dhe/ose shkon në një llogari,
  me butona për kapitalin e pronarit, huatë, shpenzimet, qiranë, pagat. Nga fatura: **Arkëto me arkë / Paguaj me arkë**.
- Nuk lejohen: transferet arkë ↔ bankë (regjistrohen te Banka nga ekstrakti, që të mos dyfishohen), 1200/2100 pa faturë, 1400/2200.
- **Arka nuk del në minus** në asnjë ditë nga data e mandatit e tutje; kontrollohet edhe kur anulohet një arkëtim.
- Anulimi bën storno dhe i kthen faturat të papaguara. Mandati nuk ndryshon dhe nuk fshihet (`drizzle/0011_cash_rules.sql`).
- **Libri i arkës** për periudhë: saldo fillestare, çdo lëvizje (edhe ato nga banka ose gjendja fillestare) me saldo, saldo përfundimtare; printohet.
- Mandatet i bën kontabilisti; arkëtari dhe mbikëqyrësi i arkave nuk bëjnë mandate dhe nuk shohin faturat (shih **Arka e dyqanit** më poshtë).

#### Turnet e arkës

Skeda **Turnet** te faqja **Arka** hap dhe mbyll turnin e arkëtarit:

- **Hapja**: numërimi fillestar (shuma ose sipas prerjeve 500 € … 0,01 €). Diferenca me saldon e librit shënohet.
- **Gjatë turnit**: lëvizjet e arkës (mandate, kuponë të pajisjeve që lidhen me këtë arkë, banka) mblidhen sipas burimit.
- **Mbyllja**: numërimi përfundimtar; e pritura = saldo e llogarisë së arkës në librin kryesor në atë çast. Mungesa
  regjistrohet Dt 5900 / Kr arka, teprica Dt arka / Kr 4900 (burimi `cash_shift`); mund të shtohet shënim.
- Një turn i hapur për arkë; turni i mbyllur nuk ndryshohet (`drizzle/0049_priority2_rules.sql`).
- Raportet X/Z të pajisjes fiskale mbeten te **Fiskalizimi** (raporti ditor); turni është kontroll i brendshëm i parave.

#### Arka fiskale për restorante dhe bare

Te **Shitjet → Fiskalizimi → Arka fiskale**, kategoria **Restorante dhe bare** (`hospitality`)
hap pamjen me tavolina dhe menu. Bizneset e tjera vazhdojnë me arkën e zakonshme dhe barkodet.
Pas migrimit `0078_dining` dhe përditësimit të roleve, administratori cakton numrin e tavolinave
te **Fiskalizimi → Pajisjet dhe cilësimet**. Aty shfaqen edhe barazimet sipas lejeve.
Për provën e parë përdor një biznes prove me pajisje fiskale në simulim dhe artikuj aktivë me çmim e stok.

Pas migrimit `0079_dining_menu`, te **Pajisjet dhe cilësimet → Personalizo menynë** administratori
zgjedh një produkt aktiv me çmim shitjeje, kategorinë, ngjyrën e përbashkët, pozicionin (më i vogli del i pari),
fotografinë dhe preferencën. Arka tregon deri në 12 produktet kryesore sipas sasisë në porositë e paguara
në 30 ditët e fundit. Shënimi pranë produktit vlen për të gjithë sasinë e tij në porosi.
Në simulim, **Provo me 24 produkte** hap një seancë lokale pa regjistrime ose ndryshim stoku.

Pas migrimit `0080_dining_prep` dhe përditësimit të roleve, te **Personalizo menynë** cakto për çdo produkt
**Kuzhina**, **Banaku** ose **Pa dërgim** (zgjedhja fillestare). Fto stafin me rolin **Kuzhina dhe banaku**.
Te **Fiskalizimi** ky rol sheh të dy destinacionet dhe mund t'i filtrojë, pa qasje te arka ose pagesat.
Ekrani rifreskohet çdo 4 sekonda. Ruajtja e tavolinës dërgon vetëm shtesat. Ulja e sasisë prek fillimisht
shtesat më të fundit ende të pashërbyera. Stafi konfirmon anulimet dhe kalon çdo rresht nga **Porosi e re**
në **Në përgatitje**, **Gati** dhe **Shërbyer**. Kamarieri sheh produktet gati te tavolina e vet.
Pagesa nuk heq përgatitjet e pambaruara. Menyja lokale me 24 produkte nuk dërgon porosi në këtë ekran.

**Printerët e gastronomisë (0081_prep_print)**

- Në kompjuterin e printimit instalo printerët në sistemin operativ dhe hap QZ Tray 2.2.
  Lejo lidhjen vetëm për faqen e besuar të biznesit. QZ Tray mund të kërkojë konfirmim për çdo punë.
  Pa QZ Tray përdor **Manual · Shfletuesi** dhe zgjidh vetë printerin në dialog.
- Në ekranin **Kuzhina dhe banaku → Printerët → Kërko printerët** zgjidh veçmas pajisjen dhe gjerësinë
  e letrës për secilin destinacion. Provo secilin para aktivizimit automatik. Zgjedhjet ruhen në këtë
  shfletues për këtë biznes. Mbaj hapur ekranin në një kompjuter për secilin destinacion të aktivizuar.
  Filtri ndikon vetëm në pamje. Printimi automatik përfshin edhe rreshtat aktivë ende të paprintuar.
- Çdo shtesë prodhon një fletë të veçantë për produktin me sasinë e re dhe shënimet. Anulimi ka fletë
  të vetën. Ndryshimet e tavolinës ose shënimit duken në ekran dhe nuk riprintojnë produktin.
  Kontrollo printimin para se të shënosh produktin të shërbyer ose anulimin të konfirmuar.
  Në rast ndërprerjeje kontrollo letrën dhe radhën e printerit para **Riprinto**. Dërgimi i konfirmuar
  nga QZ Tray nuk garanton daljen e letrës.
- Te kuponi pas pagesës hap **Printerët** për zgjedhjen e printerit të arkës. Zgjidh letrën te kuponi,
  shtyp **Printo** dhe kontrollo fizikisht përmasat dhe QR. Kërkesat për origjinal dhe kopje vazhdojnë
  të regjistrohen para printimit. Fleta e provës nuk regjistron kupon.

1. Te **Përdoruesit**, fto secilin kamarier si **Arkëtari / shitësi**. Me llogari personale, përdoruesi
   me leje shitjeje hap turnin direkt në emrin e vet pa PIN shtesë. Për këtë rast kalo te hapi 4.
   Vetëm për kompjuter të përbashkët fto një llogari
   të veçantë me rolin **Terminal gastronomia**. Mos i jep kësaj llogarie qasje në biznese ose zyra të tjera.
2. Administratori me leje për përdoruesit cakton një PIN personal me 6 shifra për
   çdo arkëtar që ka pranuar ftesën. Mund të regjistrohet edhe një kartelë ose byzylyk me lexues USB
   që shkruan një kod prej 16–96 shkronjash latine pa thekse, shifrash, vizash ose nënvizash.
   Lexuesi duhet të dërgojë kodin si tastierë. Ruajtja me fushën NFC bosh heq kartelën e mëparshme.
3. Dil nga llogaria e administratorit dhe hyr me llogarinë e terminalit. Kamarieri zgjedh emrin,
   shkruan PIN-in ose skanon kodin dhe hap turnin. Pas pesë gabimeve hyrja bllokohet për pesë minuta.
   Përdor **Ndërro kamarierin** para largimit. Ekrani kyçet edhe pas 90 sekondash pa veprim.
4. Zgjidh tavolinën, numrin e personave dhe artikujt. **Ruaj porosinë** e zë tavolinën dhe e
   mban të hapur kur ndërrohet kamarieri. Ndryshimet e paruajtura humbin me kyçjen. Mund ta
   zhvendosësh porosinë në tavolinë të lirë ose ta anulosh para pagesës duke shënuar arsyen.
5. Rihap tavolinën dhe konfirmo pajisjen, mjedisin, shumën dhe pagesën me para ose kartelë.
   Pagesa lëshon një kupon me emrin e kamarierit dhe liron tavolinën. Nëse ndërpritet lidhja,
   kontrollo **Turni im** para riprovimit. Kuponët e turnit aktiv mund të rihapen për printim.
6. Përfundo porositë e hapura, shëno paratë e dorëzuara dhe mbyll turnin. Mbikëqyrësi kontrollon
   kuponët, paratë, kartelat dhe diferencën për çdo turn. Diferenca është shuma e dorëzuar minus
   shitjet me para në dorë të atij kamarieri në sallë.

Salla kërkon lidhje me serverin. Ka një sallë për biznes dhe një kamarier aktiv për llogari terminali.
Mund të punojnë disa terminale njëkohësisht. Barazimi i sallës nuk përfshin shitjet jashtë modulit,
kthimet dhe anulimet fiskale të mëvonshme ose paratë fillestare. Ai nuk kryen regjistrime kontabël
për diferencën dhe nuk mbyll turnin e arkës fizike. Kontrollo këto veçmas. Para heqjes së anëtarit
ose ndryshimit të rolit të tij, përfundo porositë dhe mbyll turnin e tij.

#### Arka e dyqanit: arkëtari dhe mbikëqyrësi i arkave

Dy role për dyqanin, që nuk shohin librat, faturat, kostot apo panelin financiar. Kur hyjnë në biznes, hapet direkt
**Fiskalizimi** (pa Panel, Kalendar apo Të dhënat e biznesit në meny).

| | Arkëtari (`cashier`) | Mbikëqyrësi i arkave (`cash_supervisor`) |
|---|---|---|
| Shitja me kupon fiskal | po | po |
| Turni i vet: hap, sheh të pritshmen, numëron dhe mbyll | po (skeda **Turni im**) | po |
| Turnet dhe barazimet e të gjithë arkëtarëve, mbyllja e turnit të tjetrit | jo (sheh vetëm që arka është e zënë) | po (**Arka → Turnet**) |
| Kthimet dhe anulimet e kuponëve | jo | po |
| Lista e kuponëve dhe raporti ditor | jo (vetëm kuponin e vet, për shtypje) | po |
| Blloku rezervë (ndërprerjet, kuponët e letrës, numrat e prishur) | jo | po (librat e bllokut i regjistron kontabilisti) |
| Derdhja e parave në bankë | jo | po |
| Mandatet, faturat, artikujt me kosto, cilësimet fiskale | jo | jo |

- Arka merr artikujt nga `GET /fiscal/items`: vetëm kodi, barkodi, emri, njësia, TVSH dhe çmimi i shitjes.
- **Derdhja në bankë** (**Arka → Derdhje në bankë**): data, shuma, banka dhe nr. i fletëderdhjes. Postohet Dt 1190 Para në
  tranzit / Kr arka (1190 krijohet vetë herën e parë); arka nuk lejohet në minus. Kur paratë dalin në ekstrakt, kontabilisti
  e përputh lëvizjen e bankës me 1190; saldoja e mbetur te 1190 tregon derdhjet që ende s'kanë arritur.
- Lejet e reja: `fiscal.return`, `fiscal.price`, `fiscal.backup`, `cash.shift`, `cash.deposit` (kontabilisti dhe kontabilisti kryesor i kanë të gjitha).

### Gjendja fillestare

Kur një biznes fillon në Klemora (në fillim të vitit ose gjatë vitit, nga një program tjetër), faqja
**Gjendja fillestare** merr saldot e llogarive në atë datë dhe faturat që ishin ende të papaguara.

- Saldot shkruhen për çdo llogari (debi ose kredi); shumat pranohen edhe si `1.000,00`. Diferenca mund të çohet
  me një klik në 3200 Fitimi i mbajtur. Postohet vetëm kur debi = kredi.
- 1200 Klientët dhe 2100 Furnitorët nuk shkruhen me dorë: dalin nga faturat e papaguara (klienti/furnitori, numri, data,
  afati, shuma e papaguar). Këto bëhen fatura "Fillestare": dalin te Shitjet/Blerjet, pagesat e tyre përputhen te Banka,
  por nuk kanë rreshta dhe nuk hyjnë në librat e TVSH-së (janë deklaruar më parë).
- Numri i vjetër i shitjes në të njëjtin vit (p.sh. `2026-0050`) e vazhdon numërimin: fatura e parë e re merr `2026-0051`.
- Data nuk mund të jetë pas regjistrimit të parë të postuar. Drafti ruhet edhe i paplotë; postimi bën një regjistrim
  `opening` në librin kryesor.
- Ndryshimi: **Rihap për ndryshim** bën storno, anulon faturat fillestare dhe kthen draftin. Nuk lejohet kur një faturë
  fillestare ka pagesë nga banka (hiqet më parë përputhja).
- E poston kontabilisti kryesor (leja `opening.manage`); të tjerët e shohin.
- Kontrolli i TVSH-së me librin kryesor nuk numëron saldot fillestare të 2200/1400 dhe pagesat e TVSH-së nga banka.

### Periudhat dhe mbyllja e vitit

Faqja **Periudhat** tregon çdo vit nga regjistrimi i parë: rezultatin, muajt (regjistrime, drafte, i mbyllur apo jo).

- **Muajt** mbyllen dhe rihapen me një klik. Muaji i mbyllur nuk pranon asnjë postim: as manual, as faturë, bankë, arkë
  apo doganë me datë në të. Mbyllet vetëm pa drafte.
- **Mbyllja e vitit** tregon më parë regjistrimin: çdo llogari të hyrash e shpenzimesh kthehet në zero dhe rezultati
  kalon në 3200 Fitimi i mbajtur, me regjistrimin `closing` më 31.12; pastaj mbyllen të 12 muajt.
  Kërkon që viti të ketë mbaruar, të mos ketë drafte dhe vitet e mëparshme me regjistrime të jenë mbyllur.
- **Rihapja** (vetëm viti i fundit i mbyllur): storno e mbylljes më 31.12 dhe hapen të 12 muajt.
- Pasqyra e të ardhurave nuk i numëron regjistrimet e mbylljes, ndaj tregon rezultatin edhe për vitet e mbyllura.
- E bën kontabilisti kryesor (leja `period.close`); të tjerët e shohin.
- Baza (`0013_fiscal_years_rules.sql`): viti i mbyllur ka të 12 muajt të mbyllur dhe të hyrat/shpenzimet zero, rezultati
  përputhet me regjistrimin; regjistrimi `closing` ekziston vetëm me vitin e mbyllur dhe stornohet vetëm kur rihapet;
  muajt e një viti të mbyllur nuk rihapen.

### Raportet

Faqja **Raportet** mbledh raportet financiare. Të gjitha lexojnë vetëm regjistrimet e postuara, kanë filtrat në URL
(lidhja hap të njëjtin raport) dhe printohen ose ruhen si PDF me emrin dhe NUI-n e biznesit.

- **Bilanci i gjendjes** në një datë: asetet afatgjata (16xx–19xx) dhe afatshkurtra, detyrimet, kapitali. Rezultati i vitit
  dhe i viteve të kaluara të pambyllura shfaqen si rreshta të kapitalit; vitet e mbyllura janë në 3200. Paralajmëron
  nëse asetet nuk barazohen me detyrimet dhe kapitalin.
- **Pasqyra e të ardhurave** për një periudhë: të hyrat, kosto e mallrave (51xx) dhe fitimi bruto, shpenzimet,
  fitimi para tatimit; me krahasim me të njëjtën periudhë një vit më parë.
- **Kartela e llogarisë**: saldo fillestare, çdo lëvizje me numrin e regjistrimit dhe burimin, saldo pas çdo rreshti.
  Hapet edhe duke klikuar një llogari te bilanci, pasqyra ose bilanci provues.
- **Kartela e partnerit** (si klient ose si furnitor): faturat, anulimet dhe pagesat nga banka e arka, me saldo.
- **Mosha e borxheve**: faturat e papaguara në një datë sipas ditëve pas afatit (pa skaduar, 1–30, 31–60, 61–90,
  mbi 90), për klientët ose furnitorët. Shuma krahasohet me saldon e 1200/2100 që çdo diferencë të duket.
- **Rrjedha e parasë** (metoda indirekte) për një periudhë: fitimi, amortizimi, ndryshimet në kapitalin punues
  (klientët, stoqet, furnitorët, TVSH…), investimet (16xx–19xx) dhe financimi (huatë, kapitali, tërheqjet). Çdo llogari
  që s'është para (11xx) hyn në një grup, kështu ndryshimi i parasë barazohet gjithmonë me saldot e 11xx; regjistrimi
  i gjendjes fillestare hyn te paraja fillestare, jo te lëvizjet.
- **Ndryshimet në kapital** për një vit: kapitali i pronarit, rezervat, fitimi i mbajtur dhe rezultati i vitit, me gjendjen
  fillestare, rezultatin, tërheqjet/dividendët, mbylljen e vitit dhe të tjerat. Gjendja përfundimtare = kapitali në bilanc.
- Të dyja shkarkohen në Excel/PDF (`exports/cash-flow`, `exports/equity-changes`). Klasifikimi i llogarive ndjek planin
  kontabël; kontabilisti duhet ta rishikojë para përdorimit në pasqyrat vjetore.

Rregullat kryesore zbatohen edhe nga baza, jo vetëm nga kodi:
debi = kredi, regjistrimi i postuar nuk ndryshohet, periudha e mbyllur nuk pranon postime,
dhe një biznes nuk sheh asnjëherë të dhënat e një tjetri.

### Paneli

**Paneli** është faqja e parë e biznesit; në faqen kryesore çdo biznes ka afatin e radhës, borxhet e vonuara dhe detyrat.
Secili përdorues sheh vetëm pjesët që i lejon roli (p.sh. llogaritësi i pagave vetëm afatin e pagave).

- **Afatet** e muajit të kaluar: deklarata e TVSH-së më 20 (me shumën për pagesë ose tepricën), tatimi në burim më 15,
  pagat dhe kontributet më 15 (shfaqet vetëm kur ka punonjës në atë muaj). Afati quhet **i kryer vetëm kur deklarata
  është shënuar si e dorëzuar** (shih më poshtë), jo kur kalon data; pas datës pa shënim del i vonuar. Kur shifrat e muajit
  ndryshojnë pas dorëzimit, shënimi e thotë (duhet deklaratë korrigjuese).
- **Për t'u kryer**: kuponë fiskalë në pritje ose të refuzuar, lëvizje bankare pa përputhje, fatura dhe regjistrime në draft,
  muaji i kaluar i pambyllur (pas datës 20) dhe viti i kaluar i pambyllur.
- **Shifrat**: të hyrat dhe shpenzimet e muajit (me muajin e kaluar) dhe rezultati i vitit nga libri kryesor, pa mbylljen
  e vitit; paraja në bankë dhe arkë; shitjet me kupon sot (kur ka pajisje fiskale).
- **Grafiku** i 12 muajve të fundit (me tabelë si alternativë) dhe **borxhet**: të hapura, me afat të kaluar, me afat
  brenda 7 ditëve, dhe 5 faturat më të vonuara.

### Të dhënat e biznesit

Faqja **Të dhënat** (menyja kryesore) tregon dhe ndryshon emrin, formën juridike (biznes individual, SH.P.K., SH.A.,
ortakëri, tjetër), NUI-në, numrin fiskal, adresën, komunën dhe TVSH-në: i regjistruar apo jo, numri i TVSH-së dhe
**data e regjistrimit**. Ndryshon vetëm pronari ose administratori i zyrës (`PUT /businesses/:id`, edhe baza e kufizon);
çdo ndryshim shkon në regjistrin e auditimit me vlerën e vjetër dhe të renë. Veprimtaria (kategoria) nuk ndryshon sepse
prej saj varet plani kontabël.

- Para datës së regjistrimit faturat e shitjes kanë vetëm TVSH 0% / të liruar dhe TVSH e blerjeve shkon në kosto.
- Data nuk mund të vihet pas një shitjeje që është lëshuar me TVSH. Aplikacioni mban vetëm statusin e tanishëm dhe një datë
  regjistrimi (jo historikun e çregjistrimeve): pas çregjistrimit, dokumentet e vjetra mbeten siç u lëshuan dhe të rejat
  janë pa TVSH.
- Kur biznesi kalon në TVSH, faqja paralajmëron për faturat e blerjes në periudhën e re që u regjistruan pa zbritje: nëse
  TVSH e tyre zbritet, anuloji dhe regjistroji sërish.

### Deklaratat e dorëzuara

Pasi deklarata dorëzohet në EDI të ATK-së, shënohet në aplikacion: te faqja **TVSH** (muaji), te **Tatimi në burim**
(muaji) dhe te listëpagesa e muajit (**Pagat**). Shënohet data e dorëzimit dhe, sipas dëshirës, numri i konfirmimit nga
EDI; te TVSH-ja me tepricë mund të zgjidhet *kërkoj rimbursimin* (atëherë teprica nuk bartet).

- Ruhen shifrat e aplikacionit në atë çast (pamja e deklaratës). Nëse librat e muajit ndryshojnë më pas (p.sh. faturë e
  vonuar), faqja dhe paneli tregojnë "ndryshuar pas dorëzimit": dorëzo deklaratë korrigjuese në EDI, anulo shënimin dhe
  shëno të renë.
- Shënimi nuk ndryshohet as fshihet; vetëm anulohet me arsye (në regjistrin e auditimit). Një muaj ka një deklaratë të
  vlefshme për lloj. Shënohet vetëm pasi mbaron muaji dhe me datë jo në të ardhmen.
- Pagat: kërkohet listëpagesa e postuar; shuma = tatimi + kontributet (punëtori dhe punëdhënësi).
- Lejet: TVSH dhe tatimi në burim me lejen e postimit të regjistrimeve, pagat me lejen e pagave.
- Aplikacioni nuk e dërgon deklaratën në EDI (nuk ka API publike); shënimi është evidenca e brendshme.

### Gjurmët e veprimeve dhe kyçjet

- Faqja **Gjurmët e veprimeve** (menyja, leja `audit.read`: kontabilisti kryesor, auditori, zyra) tregon regjistrin e
  auditimit të biznesit: kush, kur, çfarë veprimi, mbi cilin dokument, me vlerën e vjetër dhe të renë. Filtrat: data,
  përdoruesi, lloji i dokumentit, veprimi, teksti; faqe nga 10 deri 500 rreshta. Regjistri nuk ndryshohet as fshihet.
- **Kyçjet**: te **Cilësimet** çdo përdorues sheh kyçjet e veta (koha, IP, shfletuesi, suksesi, fjalëkalim i gabuar,
  hapi i dytë). Pronari dhe administratori i zyrës shohin kyçjet e anëtarëve të zyrës (edhe vetëm të dështuarat).
  Kyçjet shkruhen nga baza me funksion të veçantë; API nuk mund t'i ndryshojë (`0049_priority2_rules.sql`).

### Fatura në PDF dhe me email

- Te fatura e shitjes e lëshuar: **Hap PDF** (A4, me "FATURË TATIMORE" kur biznesi ka TVSH, IBAN-in, NUI-të dhe
  totalet sipas normës; e anuluara ka vulën "ANULUAR") dhe **Dërgo me email** te klienti (adresa e partnerit ose tjetër,
  me mesazh) me PDF-në bashkëngjitur. Historiku i dërgimeve shfaqet poshtë; dërgimi shkon në regjistrin e auditimit.
- Përdor të njëjtin `SMTP_URL` si kujtesat; pa të, email-i vetëm regjistrohet ("i regjistruar").
- **Fiskalizimi i faturave**: sipas UA MF 01/2026 kuponi fiskal është për konsumatorin final (neni 5); furnizimet ndaj
  bizneseve bëhen me faturë tatimore, dhe biznesi që furnizon vetëm biznese nuk e ka detyrë sistemin fiskal (neni 31.5).
  Nuk ka ende kërkesë për fiskalizim elektronik të faturave B2B, ndaj aplikacioni nuk e bën; do të shtohet kur ATK ta publikojë.

### Bashkëngjitjet

Faturat (shitje dhe blerje), notat e kreditit, regjistrimet, deklaratat doganore, asetet, mandatet dhe deklaratat e
dorëzuara (në ndërfaqe tani te fatura, aseti dhe deklarata e dorëzuar; të tjerat përmes API-së) mund të kenë skedarë: skanimi i faturës, kontrata, garancia, konfirmimi i EDI-së.

- Llojet: PDF, PNG, JPG, WebP, Excel, Word, CSV, TXT, XML; deri në 20 MB. Lloji kontrollohet nga përmbajtja, jo nga emri.
- Leja ndjek dokumentin: kush e sheh dokumentin i sheh skedarët; kush e regjistron mund të shtojë dhe heqë.
- Heqja është e butë (mbetet në regjistrin e auditimit); skedari fshihet nga disku vetëm kur s'e përdor më asnjë.
- Ruhen në disk te `ATTACHMENTS_DIR` (parazgjedhur `apps/api/storage/attachments`), sipas biznesit dhe hash-it SHA-256.
  **Kjo dosje duhet përfshirë në kopjet rezervë** krahas bazës; `pg_dump` nuk i përmban. Nuk ka ende ruajtje në S3.

### Kopjet rezervë dhe rikthimi

```bash
pnpm db:backup                                   # backups/kontabilist-VVVVMMDD-OOMMSS.dump + .sha256
USE_DOCKER=1 pnpm db:backup                      # pg_dump brenda kontejnerit postgres të docker compose
BACKUP_DIR=/mnt/kopjet KEEP_DAYS=60 pnpm db:backup
pnpm db:restore backups/kontabilist-20261207-020000.dump kontabilist_prova
```

- `scripts/backup.sh` merr kopjen e plotë me `pg_dump` (format i ngjeshur), kontrollon që lexohet, shkruan sha256 dhe fshin
  kopjet më të vjetra se `KEEP_DAYS` (30). Për kopje të përditshme, p.sh. në cron: `0 2 * * * cd /rruga/Kontabilitet && pnpm db:backup`.
  Mbaje të paktën një kopje jashtë serverit (disk tjetër ose ruajtje në re).
- `scripts/restore.sh` kontrollon sha256, krijon një bazë **të re** (nuk mbishkruan kurrë bazën ekzistuese), krijon rolin
  `kontabilist_app` nëse mungon, rikthen kopjen dhe ekzekuton `scripts/verify-restore.sql`: migrimet, numri i të dhënave,
  çdo regjistrim dhe bilanci provë i çdo biznesi në ekuilibër, RLS aktiv në çdo tabelë të biznesit, rregullat e bazës dhe të
  drejtat e rolit, numërimi i faturave pa boshllëqe. Me `COMPARE_URL=<baza burim>` krahason numrin e rreshtave tabelë për tabelë.
- Për të kaluar te baza e rikthyer: ndrysho emrin e bazës në `DATABASE_URL` dhe `DATABASE_ADMIN_URL` dhe rinise API-në.
- **Sekretet nuk janë në kopje**: çelësat e fiskalizimit (me `FISCAL_KEY_STORE=local`) dhe sekretet e verifikimit me dy hapa
  janë të enkriptuar me `FISCAL_KEY_SECRET` / `TWO_FACTOR_SECRET` (ose `JWT_SECRET`). Ruaji këto (skedari `.env`) veçmas dhe
  në vend të sigurt: pa to, pajisjet fiskale duhen regjistruar sërish dhe përdoruesit duhet ta rivendosin verifikimin me dy hapa.
  Me `aws-kms` çelësat janë në KMS dhe nuk fshihen me bazën.
- Provuar: kopja e bazës demo u rikthye në bazë të re, kontrolli kaloi, numri i rreshtave përputhet në çdo tabelë dhe
  API e nisur mbi bazën e rikthyer jep të njëjtin bilanc provues si origjinali.

### Kujtesat me email

- **Kujtesat për pagesë** (Shitjet → *Kujtesat për pagesë*): hapat në ditë pas afatit (p.sh. 3, 15, 30). Çdo mëngjes del
  një email për klient me të gjitha faturat që kanë arritur hapin e radhës: numri, data, afati, ditët e vonesës, shuma e
  mbetur, totali, IBAN-et e biznesit (nga Banka) dhe nënshkrimi me NUI. Çdo hap dërgohet një herë për faturë; pas një
  kujtese, edhe me dorë, pritet 3 ditë; fatura e paguar nuk kujtohet. Klientët pa email shfaqen në listë për t'u plotësuar.
- **Me dorë**: te fatura, *Dërgo kujtesë me email* (marrës dhe tekst sipas dëshirës), dhe *Dërgo tani* për listën e ditës.
- **Email-et e dërguara** ruhen me përmbajtjen dhe statusin (dërguar, dështoi, vetëm regjistruar); kur dërgimi dështon,
  hapi lirohet dhe provohet sërish. Baza nuk lejon ndryshimin e përmbajtjes së email-it (`drizzle/0021_reminders_rules.sql`).
- **Njoftimet për afatet** (për kontabilistët): një email në ditë kur afati më i afërt i një biznesi është pas 5 ose 2 ditësh,
  ose sot, me detyrat urgjente. Ndalen te *Cilësimet* (lart djathtas).
- Konfigurimi në `apps/api/.env`: `SMTP_URL` (p.sh. `smtps://user:pass@smtp.example.com:465`), `MAIL_FROM`, dhe
  `REMINDERS_ENABLED=true` për dërgimin automatik çdo ditë pas orës `REMINDERS_HOUR` (8, koha e Kosovës).
  Pa `SMTP_URL` email-et vetëm regjistrohen dhe shihen te *Email-et e dërguara*.

### Portali i klientit (Dokumentet)

Biznesi ngarkon faturat, ekstraktet dhe dokumentet e tjera; zyra i regjistron ose i refuzon me arsye. Faqja **Dokumentet** është e para në menynë e biznesit.

- **Klienti** (roli "pronari i biznesit", leja `documents.upload`): ngarkon PDF, foto (edhe me kamerën e telefonit), Excel ose XML deri në 20 MB, me llojin, muajin dhe një shënim. Sheh kërkesat e zyrës me afatin, statusin e çdo dokumenti (e re / e përpunuar / e refuzuar me arsye) dhe faturën ku u regjistrua. Dokumentin e ri mund ta tërheqë. Sheh raportet, faturat dhe borxhet, por jo regjistrimet kontabël.
- **Kërkesat e zyrës** (leja `documents.manage`): "Krijo kërkesat e muajit" krijon me një klik ekstraktin e çdo llogarie bankare, faturat e blerjes dhe ndryshimet në paga (kur ka punonjës), me afat më 5 të muajit pasues; mund të shtohet edhe një kërkesë e lirë (p.sh. kontrata e qirasë). Klienti njoftohet me email me lidhjen te faqja. Ngarkimi për një kërkesë e shënon të plotësuar; zyra e shënon edhe me dorë ("Shëno të marrë"), e anulon ose e rihap.
- **Përpunimi**: "Regjistro si faturë blerjeje" hap formën e faturës me dokumentin pranë (PDF ose foto); pas ruajtjes dokumenti shënohet i përpunuar dhe skedari i bashkëngjitet faturës pa u ngarkuar sërish. Për të tjerat: "Shëno të përpunuar" me shënim, ose "Refuzo" me arsye që e sheh klienti. Kur refuzohet ose tërhiqet dokumenti i vetëm i një kërkese, kërkesa rihapet.
- **Paneli**: zyra sheh "Dokumente të reja nga klienti" dhe kërkesat me afat të kaluar; klienti sheh "Dokumente që kërkon zyra e kontabilitetit".
- **Baza**: dokumentet dhe kërkesat nuk fshihen; skedari, ngarkuesi dhe data nuk ndryshohen; statusi kalon vetëm nga "e re", refuzimi kërkon arsye dhe tërheqjen e bën vetëm ngarkuesi; dokumenti lidhet vetëm me një faturë/aset të të njëjtit biznes (`drizzle/0053_client_portal_rules.sql`). Çdo veprim shkon te Gjurmët e veprimeve.

### Përdoruesit e biznesit

Te **Përdoruesit** (menyja e biznesit, për pronarin/administratorin e zyrës dhe kontabilistin kryesor) ftohet dikush me email dhe rol: pronari i biznesit (sheh raportet, faturat dhe borxhet, ngarkon dokumente; nuk sheh regjistrimet kontabël dhe nuk regjistron), arkëtari, mbikëqyrësi i arkave, kontabilisti, kontabilisti kryesor, llogaritësi i pagave, punonjësi ose auditori.

- I ftuari merr një lidhje që vlen 7 ditë dhe përdoret një herë. Pa llogari, krijon fjalëkalimin; me llogari, kyçet. Ftesën e pranon vetëm llogaria me email-in e ftesës.
- Në Railway Hobby përdor Brevo për ftesat përmes HTTPS. Te variablat private të API-së vendos
  `BREVO_INVITE_API_KEY` (çelës API i Brevo), `BREVO_INVITE_FROM` (vetëm adresa e verifikuar)
  dhe `WEB_ORIGIN` (adresa publike HTTPS e web-it pa shteg). Pas deploy-it provo me një adresë
  tënden te **Përdoruesit → Fto një përdorues**. Kontrollo pranimin edhe në kutinë e email-it.
- Me këtë çelës vetëm ftesat dhe ridërgimet kalojnë në Brevo. Pa çelës përdoret `SMTP_URL`.
  Kur mungojnë të dyja ose dërgimi dështon, përdor "Kopjo". Ridërgimi zëvendëson lidhjen e vjetër.
- Ftesat ridërgohen (lidhja e vjetër nuk vlen më) ose anulohen; rolet ndryshohen dhe qasja hiqet nga e njëjta faqe.
- Menyja, paneli dhe butonat e veprimeve shfaqin vetëm atë që lejon roli; një faqe pa leje (edhe me lidhje direkte) tregon "Nuk keni qasje në këtë faqe". Lejet i zbaton edhe API-ja (me mesazh si "Roli juaj nuk lejon krijimin dhe ndryshimin e faturave") dhe baza (RLS).
- Kontabilisti kryesor fton, ndryshon rolet dhe heq qasjen vetëm në bizneset ku e ka këtë rol, por jo qasjen e vet:
  këtë e ndryshon vetëm pronari/administratori i zyrës (e ruan edhe baza, `drizzle/0062_member_managers.sql`).
  Shtimi i drejtpërdrejtë pa ftesë mbetet vetëm për zyrën.
- Në bazë ruhet vetëm hash-i i tokenit. Ftesat i sheh vetëm kush menaxhon përdoruesit e atij biznesi; pranimi bëhet me funksionin `app_accept_invitation`, që kontrollon afatin, statusin dhe email-in (`drizzle/0023_invitations_rules.sql`).

### Verifikimi me dy hapa

Te **Cilësimet** çdo përdorues e aktivizon: konfirmon fjalëkalimin, skanon kodin QR me Google Authenticator, Microsoft
Authenticator, 1Password ose ndonjë aplikacion tjetër TOTP, dhe shkruan kodin e parë. Merr 10 kode rezervë, që shfaqen vetëm një herë.

- Në kyçje, pas fjalëkalimit kërkohet kodi 6-shifror. Pa telefon, hyhet me një kod rezervë (secili vlen një herë) dhe pastaj krijohen kode të reja.
- I njëjti kod nuk pranohet dy herë. Pas 5 kodeve të gabuara, verifikimi bllokohet për 15 minuta.
- Çaktivizimi kërkon fjalëkalimin dhe një kod.
- Pronari ose administratori i zyrës mund ta bëjë të detyrueshëm për të gjithë anëtarët e zyrës. Kush s'e ka, në kyçjen e radhës
  mund vetëm ta aktivizojë, pa qasje në biznese derisa ta bëjë. Sesionet e hapura vazhdojnë deri në skadim (12 orë).
  Kërkesa vlen për anëtarët e zyrës, jo për përdoruesit e ftuar në një biznes (pronari i biznesit, arkëtari).
- Sekreti ruhet i enkriptuar (AES-256-GCM me `TWO_FACTOR_SECRET`, ose `JWT_SECRET`); nga kodet rezervë ruhet vetëm hash-i.

### Kufiri i parave në dorë

Nga 1 qershori 2026 pagesat me para në dorë mbi 2.000 € me një partner nuk lejohen (Vendimi Nr. 19/2026). Aplikacioni refuzon:

- mandatin e arkës me partner mbi 2.000 €;
- mandatet me të njëjtin partner në të njëjtën ditë që bashkë kalojnë 2.000 €;
- pagesën me arkë të një fature kur bashkë me pagesat e mëparshme me arkë kalon 2.000 € (ndarja e pagesës);
- kuponin fiskal (shitje ose kthim) me më shumë se 2.000 € me para në dorë; pjesa tjetër paguhet me kartelë ose transfer.

Mandatet pa partner (kapitali, tërheqjet e pronarit, shpenzimet e vogla) nuk preken. Kufiri ruhet me datë fillimi në
`apps/api/src/common/cash-limit.ts`, që një ndryshim ligjor të shtohet aty.

### Tatimi në burim

Kur biznesi i paguan qira një personi fizik, interes, të drejta pronësore, fermerëve ose një jorezidenti, tatimin e mban vetë
dhe ia paguan ATK-së. Në aplikacion:

- Te fatura e blerjes, seksioni **Tatimi i mbajtur në burim**: zgjidhet kategoria, norma plotësohet vetë dhe mund të ndryshohet.
  Tatimi = baza (pa TVSH) × norma, i rrumbullakuar në cent. Fatura mbetet me totalin e plotë; furnitorit i mbetet për pagesë
  totali minus tatimi.
- Kur fatura regjistrohet: Dt 2100 / Cr 2330 për tatimin dhe një rresht "tatim i mbajtur në burim" te pagesat e faturës.
  Pagesa te ATK-ja regjistrohet me bankë ose arkë në llogarinë 2330.
- **Tatimet → Tatimi në burim**: deklarata mujore (sipas kategorisë dhe marrësit, me nr. personal ose NUI, afati më 15 të
  muajit pasues, formulari WR në EDI), gjendja e llogarisë 2330 dhe lista vjetore e marrësve (afati 31 janar), të dyja edhe në CSV.
  Paneli e shfaq afatin kur muaji i kaluar ka tatim të mbajtur.
- Partneri ka fushën **Nr. personal** (10 shifra) për marrësit persona fizikë.
- Baza e mbron: fushat e tatimit nuk ndryshojnë pas regjistrimit, tatimi duhet të përputhet me pagesën dhe me 2330, rreshti i
  tatimit nuk fshihet, dhe nota krediti nuk lejohet për faturë me tatim në burim (anulohet fatura dhe regjistrohet e re).

Normat ruhen me datë në `apps/api/src/common/withholding.ts`. Qiraja 9%, interesi, të drejtat pronësore dhe fitimet 10% janë
kontrolluar; fermerët, mbeturinat metalike, jorezidentët dhe "të tjera" janë shënuar si të pakontrolluara dhe formulari
paralajmëron. Kontrolloji me ATK-në ose kontabilistin para përdorimit.

### Parapagimet tremujore

Faqja **Tatimet → Parapagimet tremujore** llogarit dhe regjistron këstet e tatimit në të ardhura:

- **Regjimi i vitit**: shoqëri (TAK, 10% e fitimit), biznes individual (TAP, shkallët vjetore 0 / 8 / 10%), sipas
  qarkullimit për të ardhura deri në 30.000 € (3% tregti, transport, bujqësi; 9% shërbime, profesione, zeje; minimumi
  37,50 € për tremujor me të hyra) ose i liruar (OJQ). Paracaktohet nga kategoria dhe viti i kaluar; ruhet për çdo vit.
- **Mënyra** (sipas fitimit): 1/4 e 110% të tatimit të vitit të kaluar (sipas deklaratës vjetore, ose i vlerësuar nga libri),
  ose sipas fitimit të vërtetë deri në fund të tremujorit minus këstet e mëparshme. Fitimi dhe të hyrat merren nga libri kryesor.
- **Deklarimi**: sipas radhës, pasi të mbarojë tremujori; shuma mund të ndryshohet. Regjistrimi Dt 1510 (tatimi i parapaguar) /
  Kr 2400 në ditën e fundit të tremujorit; kësti 0 deklarohet pa regjistrim. Pagesa te ATK-ja me bankë ose arkë në 2400.
- **Afatet**: 15 prill, 15 korrik, 15 tetor, 15 janar; deklarata vjetore 31 mars. Paneli e shfaq afatin në muajin e tij.
- **Anulimi** nga kësti i fundit, me storno (në datën e sotme kur muaji është mbyllur). Baza nuk lejon ndryshimin ose fshirjen
  e këstit dhe kërkon që regjistrimi të jetë vetëm Dt 1510 / Kr 2400 me shumën e tij.
- Faqja tregon edhe tatimin vjetor të vlerësuar nga libri dhe sa mbetet (ose teprica) për deklaratën vjetore, dhe paralajmëron kur
  regjimi sipas qarkullimit kalon 30.000 €.

Normat dhe afatet janë në `apps/api/src/common/income-tax.ts`. Burimet janë përmbledhje (PwC, Deloitte, broshura e ATK-së),
jo teksti i ligjit; kontrolloji me ATK-në ose kontabilistin. Fitimi në libër nuk përfshin rregullimet tatimore
(shpenzimet e panjohura, humbjet e bartura), prandaj kësti është një vlerësim që kontabilisti e korrigjon.

### Deklarata vjetore e tatimit

Faqja **Tatimet → Deklarata vjetore** përgatit deklaratën e vitit (afati 31 mars) me rreshta të numëruar:

1–3. Të hyrat, shpenzimet dhe fitimi nga libri kryesor (pa tatimin në fitim 5800 dhe pa mbylljen e vitit).
4. Rregullimet: gjobat dhe ndëshkimet (+), shpenzimet e përfaqësimit mbi 1% të të hyrave (+), shpenzime të tjera të pazbritshme (+),
   të hyra të liruara (−), zbritje të tjera (−). Diferenca e amortizimit kontabël me atë tatimor merret vetë nga Asetet fikse.
5–7. Humbjet e bartura: nga deklaratat e dorëzuara me humbje dhe nga humbjet e viteve para aplikacionit (të shënuara me dorë),
   jo më të vjetra se 4 vjet, më e vjetra e para.
8. Tatimi: 10% për shoqëritë, shkallët 0 / 8 / 10% për biznesin individual; për regjimin sipas qarkullimit, shuma e tremujorëve.
9–10. Minus këstet tremujore të deklaruara = për pagesë ose tepricë.

Drafti ruhet dhe rillogaritet sa herë ndryshon libri. **Dorëzo dhe regjistro** (pas 31 dhjetorit, me dhjetorin dhe vitin të hapur)
ngrin shifrat dhe regjistron më 31.12: Dt 5800 tatimi / Kr 1510 këstet (deri te tatimi) / Kr 2400 pjesa e mbetur; teprica mbetet në 1510.
Pas dorëzimit këstet e atij viti nuk ndryshojnë, dhe këstet e vitit pasues sipas metodës "viti i kaluar" llogariten nga tatimi i deklaratës.
Anulimi bën storno dhe një draft të ri me të njëjtat rregullime. Faqja printohet (Printo / PDF); deklarata plotësohet në EDI me dorë.
Paneli tregon afatin nga janari deri në mars.

Rregullat (4 vjet humbje, 1% përfaqësimi) janë në `apps/api/src/common/income-tax.ts`, nga përmbledhjet e PwC dhe Deloitte; kontrolloji
me kontabilistin. Rregullimet e tjera (p.sh. donacionet, shpenzimet pa dokument) shënohen me dorë.

### Kalendari i afateve

Faqja **Kalendari** (te çdo biznes, dhe për gjithë zyrën nga faqja e parë) tregon në muaj ose listë:

- **Afatet ligjore** me statusin: TVSH-ja më 20, tatimi në burim dhe pagat më 15 të muajit pasues, parapagimet tremujore dhe deklarata vjetore më 31 mars. Shënohen "kryer" vetë kur deklarata dorëzohet, kësti regjistrohet ose deklarata vjetore dorëzohet.
- **Dokumentet e kërkuara** nga klienti, **faturat e blerjes** që duhen paguar (sipas ditës) dhe **afatet e veta** (qiraja, lejet e punës, sigurimet) me përsëritje mujore, tremujore ose vjetore, shumë, shënim dhe "kujto X ditë para"; çdo përsëritje shënohet e kryer më vete (leja `calendar.manage`).
- **Njoftimet me email**: te Cilësimet zgjidhen ditët para afatit (p.sh. 5, 2 dhe ditën e afatit); përmbledhja ditore përfshin edhe afatet e veta.
- **Kalendari i telefonit**: te Cilësimet krijohet një lidhje private `.ics` (Google, Apple, Outlook) me kujtesat në orën 9:00; lidhja mund të fshihet dhe të krijohet e re.
- **Baza**: afati i vet ndryshohet vetëm nga krijuesi brenda biznesit; shënimi "kryer" vetëm për një datë të vërtetë të përsëritjes; lidhja ruhet vetëm si hash (`drizzle/0055_calendar_rules.sql`).

### Leximi i faturave të blerjes (OCR)

Te **Faturë blerjeje** butoni "Lexo faturën (PDF/foto)" plotëson furnitorin, numrin, datat dhe shumat sipas normës së TVSH-së; dokumenti i klientit (Dokumentet → "Regjistro si faturë blerjeje") lexohet vetë. Asgjë nuk ruhet pa kontrollin e përdoruesit.

- PDF me tekst lexohet drejtpërdrejt; PDF e skanuar dhe fotot me Tesseract (shqip + anglisht) në server, pa dërguar skedarin askund.
- Furnitori gjendet sipas NUI-së, numrit të TVSH-së ose emrit (NUI-ja e vetë biznesit dhe të dhënat e blerësit anashkalohen); llogaria propozohet nga blerjet e mëparshme të furnitorit. Furnitori i ri shtohet me emrin, NUI-në dhe nr. e TVSH-së të plotësuara.
- Paralajmërime: fatura me të njëjtin numër e regjistruar tashmë, shumat që nuk barazohen me totalin, vetëm totali (supozohet 18%), foto e paqartë.
- Opsionale, **Claude** si lexues (artikujt rresht për rresht, edhe faturat e vështira): `OCR_ENGINE=claude` te `apps/api/.env`, me `ant auth login` ose `ANTHROPIC_API_KEY`. Atëherë fatura dërgohet te Anthropic; nëse s'arrihet, përdoret leximi lokal.

### Aplikacioni në telefon (PWA)

Klemora instalohet si aplikacion (Chrome/Edge/Android: "Instalo aplikacionin" lart ose te menyja; iPhone: Safari → Ndaj → Shto në ekranin bazë) dhe hapet pa shiritin e shfletuesit.

- **Dërgo dokument** (`/share`): "Fotografo" hap kamerën direkt; ose zgjidhen PDF/foto. Pas instalimit, Klemora del te **Ndaj** i galerisë, email-it dhe aplikacioneve të skanimit: skedarët mbahen në telefon derisa përdoruesi zgjedh biznesin (edhe nëse duhet të kyçet më parë) dhe shkojnë te Dokumentet.
- Pa lidhje shfaqet faqja "Pa lidhje"; arka punon si më parë pa lidhje. Në dalje fshihen kopjet në telefon.

## Faza 4: analitika, kategoritë e specializuara, e-fatura dhe bankat

### Analitika

Faqja **Analitika** e biznesit: shifrat kryesore ndaj të njëjtës periudhë një vit më parë (të hyrat, fitimi bruto dhe marzhi,
shpenzimet, rezultati, paraja, ditët e arkëtimit/pagesës), trendi mujor, shpenzimet sipas llogarisë, klientët dhe furnitorët
kryesorë, marzhi sipas artikullit, parashikimi i parasë për 8 javë (faturat sipas afatit, pagat, TVSH-ja, afatet e veta)
dhe vërejtje automatike. Faqja e zyrës krahason bizneset.

### Projektet dhe ndërtimi

- Projekti (qendra e kostos) zgjidhet te rreshtat e faturave, notave të kreditit, daljeve të materialit dhe regjistrimeve me dorë;
  fitimi, buxheti dhe përqindja e faturuar llogariten nga libri.
- Preventivi (pozicionet me sasi dhe çmim) dhe **situacionet** kumulative: faturohet vetëm diferenca, si faturë në draft te investitori,
  me garancinë e mbajtur. Baza nuk lejon sasi mbi kontratën dhe kosto te projekti i mbyllur.
- Llogaritë e ndërtimit (4250, 5110, 5150) për bizneset e reja të kategorisë ndërtim.

### Prodhimi dhe recetat

- **Norma / receta** e artikullit: përbërësit për 1 njësi, me koston e sotme dhe marzhin.
- Dokumenti **Prodhim**: lëndët dalin me koston mesatare, produkti hyn me koston e tyre + punën/energjinë.
- Artikulli **recetë** (pjatë, pije) nuk ka stok: shitja me faturë ose kupon nxjerr përbërësit; kostoja shkon te pjata në analitikë.

### E-fatura (UBL 2.1 / EN 16931)

- Fatura e shitjes dhe nota e kreditit e lëshuar shkarkohen si XML UBL 2.1 sipas EN 16931 ("Shkarko e-faturën (XML)"):
  kategoritë e TVSH-së S/Z/E/O (biznesi pa TVSH: O), njësitë UN/ECE, zbritjet si AllowanceCharge, IBAN-i për pagesë,
  referenca e faturës te nota e kreditit. Totalet ndjekin rregullat BR-CO; XML-ja validohet me skemat zyrtare UBL.
- Emaili i faturës bashkëngjit edhe XML-në (mund të çaktivizohet).
- "Lexo faturën" pranon e-faturën XML të furnitorit: lexim i saktë pa OCR, me paralajmërim nëse blerësi s'është ky biznes.
- Kanalet: shkarkim dhe email; dërgimi te ATK shtohet kur ATK të publikojë sistemin e e-faturës (`ATK_EINVOICE_URL`).

### Lidhjet me bankat (Open Banking)

Te **Banka**, për çdo llogari: "Lidh me bankën". Transaksionet merren vetë dhe dalin te "Për t’u përputhur", si importet.

- **NextGenPSD2** (Berlin Group): pronari i llogarisë jep pëlqimin te banka (SCA); shënohen ID e pëlqimit dhe tokeni,
  i cili ruhet i enkriptuar. Adresa e bankës `BANK_PSD2_URL`; certifikata eIDAS (QWAC) e ofruesit të licencuar vendoset në proxy.
  Pëlqimi që skadon (zakonisht pas 180 ditësh) shfaqet si gabim dhe ripërtërihet nga paneli.
- **Banka provë (sandbox)**: lëvizje shembull për demo dhe teste (`BANK_SANDBOX_ENABLED=false` e çaktivizon).
- Sinkronizimi në sfond çdo `BANK_SYNC_MINUTES` (parazgjedhur 360 = 4 herë në ditë, aq sa lejon PSD2 pa praninë e përdoruesit;
  `BANK_SYNC_ENABLED=false` e ndal). Çdo herë rimerren 3 ditët e fundit; dyfishimet anashkalohen nga gjurmët.
- Pauzë, "Sinkronizo tani" dhe ndërprerja (transaksionet mbeten, tokeni fshihet).

## Automatizimi i kontabilitetit

[Udhëzuesi i Fazës 5](docs/automatizimi.md) për planet, shabllonet, bankën, valutat, miratimet, kontrollin mujor dhe qendrat e kostos.

## Menaxhimi financiar

[Udhëzuesi i Fazës 6](docs/menaxhimi-financiar.md) për buxhetin, parashikimin e parasë, marzhet, degët, konsolidimin, rentabilitetin dhe raportet me email.

## Degët e biznesit

[Udhëzuesi i Fazës 7](docs/deget.md) për degët, menaxherët, stafin, arkat, magazinat, transferimet dhe çmimet e POS-it.

## Struktura

```
apps/
  api/   NestJS + Drizzle ORM + PostgreSQL (port 4000)
    drizzle/   migrimet SQL (0001 = RLS dhe rregullat e librit kryesor)
    src/       auth, businesses, ledger, invoices, customs, vat, db
    test/      teste end-to-end kundër PostgreSQL
  web/   Next.js + Tailwind (port 3000); /api/* përcillet te API
```

### Fiskalizimi

Faqja **Fiskalizimi** lëshon kuponë fiskalë sipas protokollit të ATK-së (UA MF 01/2026), të ndërtuar nga shembulli zyrtar
[fiskalizimi/pos-golang](https://github.com/fiskalizimi/pos-golang):

- **Mjediset**: *Simulim* (i parazgjedhur: kuponët nënshkruhen dhe postohen në libra, por nuk dërgohen te ATK),
  *Test* (`fiskalizimi-test.atk-ks.org`) dhe *Prodhim* (`fiskalizimi.atk-ks.org`). Kuponët e simulimit janë shitje të vërteta në libra;
  përdore në biznes prove.
- **Pajisjet (POS)**: degë + ID e POS-it, vendi, arka dhe llogaria e të hyrave. Në test/prodhim regjistrimi ndjek ATK-në:
  `POST /ca/verify/{nui}` me numrin e fiskalizimit dhe ID e aplikacionit, pastaj çelës i ri ECDSA P-256 dhe CSR
  (`C=RKS, O=NUI, OU=POS, L=Dega, CN=emri i biznesit`) që ATK e nënshkruan me `POST /ca/signcsr`.
- **Kuponi**: artikujt me çmim me TVSH dhe normë (A përjashtuar, C 0%, D 8%, E 18%), pagesat me para/kartelë dhe kusuri.
  Serializohet në Protobuf, nënshkruhet (SHA-256 + ECDSA, ASN.1) dhe dërgohet në `POST /pos/coupon`.
  Kodi QR = kuponi i qytetarit (Base64) `|` nënshkrimi; kuponi printohet në 80 mm me numrin e verifikimit dhe numrin e ATK-së.
- **Kontabilizimi** në të njëjtin transaksion: Dr arka (para) / 1260 (kartelë e të tjera, krijohet vetë),
  Cr të hyrat (baza) dhe 2200 (TVSH). Kuponët hyjnë në librin e shitjeve si një rresht ditor "Konsumatorë finalë".
- **Pa lidhje**: kuponi ruhet "në pritje" dhe ridërgohet me radhë në çdo kupon të ri, me **Dërgo tani** dhe automatikisht
  nga puna në sfond çdo `FISCAL_RESEND_SECONDS` (300; `FISCAL_RESEND_ENABLED=false` e çaktivizon). Një dërgim për biznes
  njëkohësisht, sipas numrit të kuponit; 4xx nga ATK e bën "të refuzuar" (nuk ridërgohet).
- **Zbritjet**: përqindje për rresht (nën 100%) te arka. Te ATK: `Price` = çmimi për njësi para zbritjes, `Total` = vlera e
  rreshtit pas zbritjes, `TotalDiscount` = zbritja gjithsej (cent); grupet e TVSH-së dhe të hyrat llogariten pas zbritjes.
  Kuponi printon zbritjen për rresht dhe gjithsej; kthimi rimburson çmimin pas zbritjes; anulimi e kopjon zbritjen.
  (Shembulli zyrtar e ka `TotalDiscount: 0`; mënyra e plotësimit duhet konfirmuar në mjedisin test të ATK-së.)
- **Çelësi i pajisjes** (`FISCAL_KEY_STORE`): `local` = krijohet në server dhe ruhet i enkriptuar (AES-256-GCM me
  `FISCAL_KEY_SECRET`), për zhvillim; `aws-kms` = krijohet në AWS KMS (ECC_NIST_P256, SIGN_VERIFY) dhe nuk del kurrë prej andej:
  serveri ruan vetëm referencën dhe i kërkon KMS-it nënshkrimin e kuponit, të kodit QR dhe të CSR-së. Pajisjet ekzistuese
  vazhdojnë me çelësin e tyre; faqja e pajisjeve tregon ku ruhet secili. Nëse ATK refuzon regjistrimin, çelësi i KMS
  planifikohet për fshirje.
- **Anulimi**: kupon i llojit Cancel që i referohet shitjes dhe storno e regjistrimit. Kuponi nuk ndryshohet, nuk fshihet
  dhe artikujt nuk shtohen më vonë (`drizzle/0015_fiscal_rules.sql`).
- **Kthimi** (blerësi kthen mallin në arkë): nga kuponi i shitjes, butoni **Kthim artikujsh** (ose **Kthim** te lista)
  lëshon kupon të llojit Return (`CouponType = 3`) me numrin e shitjes si `ReferenceNo`. Zgjidhen rreshtat dhe sasia
  (jo më shumë se sa u shit dhe s'është kthyer ende), me të njëjtin çmim dhe TVSH; kthimi i fundit i rreshtit merr vlerën e
  mbetur, pa mbetje centësh. Regjistrimi: Dt të hyrat (neto) dhe 2200 (TVSH) / Kr arka (para në dorë) ose 1260 (kartelë).
  Malli hyn në magazinën nga doli, me koston me të cilën doli (Dt 13xx / Kr 5100). TVSH ulet në ditën e kthimit
  (libri i shitjeve dhe raporti ditor e tregojnë me minus). Shitja me kthime nuk anulohet më; kuponi i anuluar ose i
  refuzuar nuk ka kthime. Rregullat edhe në bazë (`drizzle/0031_fiscal_returns_rules.sql`).
- **Raporti ditor** për çdo pajisje: kuponët nga–deri, shitjet, anulimet, kthimet, grupet e TVSH-së dhe mënyrat e pagesës.
- Lejet: arkëtari vetëm lëshon kuponë; kthimet dhe anulimet i bën mbikëqyrësi i arkave ose kontabilisti; vetëm kontabilisti ndryshon mjedisin dhe pajisjet.

### Shitja me lexues barkodi (market)

Lexuesi i barkodit (USB ose Bluetooth) punon si tastierë: shkruan shifrat dhe shtyp Enter. Te **Fiskalizimi → Arka fiskale**:

- Kursori qëndron te fusha e kërkimit (edhe pas çdo artikulli dhe çdo kuponi); kur dikush klikon gjetiu, shkronjat e lexuesit
  kthehen vetë te kërkimi. I njëjti artikull i skanuar sërish rrit sasinë; rreshti i fundit ndriçohet.
- Barkodi kërkohet saktësisht (pa kërkim sipas emrit); i panjohuri jep sinjal zanor dhe mesazh.
- `3*3800100000062` shet 3 copë. Kodi i artikullit ose emri shkruhen me dorë si më parë.
- **Etiketat e peshores** (EAN-13 me prefiks 20–29): `2 1 00123 01250 3` = PLU 00123, 1,250 kg. Artikulli gjendet me barkodin
  `2100123` (7 shifrat e para) ose me kodin `00123`/`123`; çdo peshim del në rresht të veçantë. Demo: `2100123012503`
  (Djathë i bardhë, Market Dardania).
- **F12** (ose Enter te "Para të marra") lëshon kuponin.
- **Arkëtari shet vetëm nga lista**, me çmimin e listës dhe pa zbritje, kur biznesi ka artikuj (pa listë, si te shërbimet,
  artikulli shkruhet me dorë). Kontrollohet edhe në server; emri dhe njësia merren nga lista. Çmimin, zbritjet dhe artikujt
  jashtë listës i bën mbikëqyrësi i arkave ose kontabilisti (leja `fiscal.price`). Shitjet pa lidhje dhe nga blloku mbajnë
  çmimin e çastit të shitjes.

### Blloku rezervë i kuponëve

Kur arka fiskale nuk punon (rryma, kompjuteri, printeri), shitja shkruhet me dorë në kupon letre nga blloku i vulosur nga ATK-ja.
Faqja **Fiskalizimi → Blloku rezervë** e mban këtë punë në rregull:

- **Blloqet**: seria, numrat nga–deri, pajisja dhe data kur u vulos. Vargjet e së njëjtës seri nuk mbivendosen; blloku me
  kuponë nuk fshihet, vetëm çaktivizohet. Për çdo bllok shihen të regjistruarit, të prishurit, sa mbeten, numri i radhës dhe
  **numrat që mungojnë** (vrimat nën numrin më të madh të shënuar).
- **Ndërprerja**: "nuk punon që nga" dhe arsyeja; e shënon mbikëqyrësi i arkave ose kontabilisti. Derisa është e hapur, arka nuk lëshon kuponë në atë
  pajisje dhe paneli tregon detyrën. Afatet: pajisja rregullohet brenda **48 orëve**, kuponët e letrës regjistrohen brenda
  **5 ditëve** pas këtij afati; tejkalimet shënohen me të kuqe. Me **Mbyll ndërprerjen** shënohet koha e rregullimit dhe
  shënimi i servisit / njoftimit te ATK-ja (nuk mbaron para kuponit të fundit të letrës).
- **Regjistrimi**: numri i letrës, data dhe ora e shkruar në të, artikujt dhe pagesa. Bëhet kupon fiskal shitjeje me
  **kohën origjinale** (fusha `Time` te ATK dhe data e kuponit): libri kryesor, TVSH dhe magazina shkojnë në ditën e letrës.
  Koha duhet të bjerë brenda një ndërprerjeje të asaj pajisjeje; muaji i mbyllur duhet rihapur më parë.
- **Kuponi i prishur**: shënohet me arsye, që numri të mos mbetet vrimë.
- Rregullat edhe në bazë (`drizzle/0043_fiscal_backup_rules.sql`): numri brenda bllokut dhe i vetëm, koha brenda ndërprerjes,
  kuponi i regjistruar është shitje e re në të njëjtën pajisje me të njëjtën kohë, kuponi i letrës nuk ndryshohet e nuk fshihet,
  dhe një kupon fiskal me kohë më të vjetër se 15 minuta lejohet vetëm si regjistrim nga blloku.

Shih [UA MF 01/2026, neni 45](https://apps.atk-ks.org/sefaplikimi/uploads/documents/87a43adf-6ee2-42e5-a5af-043c031f514f.pdf#page=38)
për afatet e ndërprerjes së plotë të pajisjes. Protokolli i ATK-së nuk ka fushë për numrin e letrës, ndaj
lidhja ruhet vetëm në aplikacion; nuk është provuar nëse ATK-ja e pranon një kupon me kohë disa ditë më të vjetër
(nëse jo, kuponi del "i refuzuar").

### SEF 8.4

- Në **Arka fiskale** ndrysho gjuhën e kontrolleve të shitjes mes shqipes dhe serbishtes me alfabet latin.
  Zgjedhja mbahet në shfletues. Katalogu i publikuar, raportet dhe kuponi mbeten në shqip.
- Për rreshtat manualë zgjidh njësinë dhe kategorinë. Për artikujt e inventarit ruhet njësia e artikullit.
  Në mungesë të zgjedhjes së kategorisë përdoret TT. Migrimi 0077 i trajton kuponët e vjetër si TT.
- Për një kërkesë të dokumentuar hap **Pajisjet dhe cilësimet → Gjendja e pajisjeve →
  Historiku i dërgimeve → Eksport për autoritetin**. Nevojiten lejet fiskale të leximit, administrimit
  dhe leja e auditimit. Zgjidh datën dhe plotëso autoritetin, referencën dhe konfirmimin.
  CSV përfshin rreshtat e kuponëve në pritje dhe të refuzuar të POS-it, plus shitjet ende të paregjistruara
  të këtij shfletuesi. Mos i mblidh totalet e përsëritura për rresht. Ruaje skedarin në vend të sigurt.
  Referenca regjistrohet në auditim. Autenticiteti i kërkesës kontrollohet nga personi përgjegjës.

### Gjendja e pajisjeve (SEF 8.3)

Te **Fiskalizimi → Pajisjet dhe cilësimet → Gjendja e pajisjeve**, rifresko gjendjen
për të parë certifikatën, kuponët në pritje, refuzimet dhe dërgimin e fundit me sukses.
Koha e fundit nuk garanton lidhje aktive. Simulimi funksionon pa certifikatë.

Për çdo POS të biznesit në Test dhe Prodhim kontrollohen lexueshmëria, periudha e
vlefshmërisë dhe përputhja e çelësit publik. Paralajmërimi 30 ditë para skadimit
është zgjedhje e aplikacionit. Këto kontrolle lokale nuk verifikojnë revokimin ose
zinxhirin e besimit të autoritetit. Nëse kontrolli dështon, ndalohen lëshimi dhe
ridërgimi për POS-in përkatës. Kuponët ekzistues mbeten në pritje. Mos i rilësho
si shitje të reja. Verifiko gjendjen me ATK para ndërhyrjes në pajisje.

Me lejet `fiscal.read` dhe `audit.read`, zgjidh **Historiku i dërgimeve** dhe datën
e fillimit të tentativës sipas orës së Kosovës. **Shkarko JSON** eksporton të dhënat
e shfaqura për atë POS dhe ditë. Një fillim pa rezultat të regjistruar nuk dëshmon
refuzim. Verifikoje në portal. Tentativat para aktivizimit të auditimit nuk rindërtohen.

### Kuponi fiskal dhe printimi (SEF 8.2)

- Migrimi 0075 shton të dhënat e lëshuesit dhe arsyen e anulimit. Shitjet e kaluara
  mbeten të pandryshuara. Për to përdoret profili aktual kur mungon kopja historike.
- Numri ditor është rendi i kuponit brenda pajisjes për datën lokale të Kosovës, sipas
  numrit të pandryshueshëm të kuponit. Përfshihen edhe kthimet dhe anulimet. Sinkronizimi
  i mëvonshëm nuk rinumëron kuponët ekzistues. Kodi i operatorit është një identifikues
  i brendshëm i qëndrueshëm për përdoruesin brenda biznesit. Verifiko me ATK nëse kërkohet
  identifikues i caktuar prej tyre. ID SEF përdor numrin e njësisë, NUI-n dhe POS-in.
- Anulimi kërkon `reason` (1–240 karaktere). Arsyeja ruhet dhe shtypet në kuponin e anulimit.
  Referenca në protokollin e ATK mbetet numri i shitjes origjinale.
- Zgjidh gjerësinë 58, 76, 80 ose 100 mm dhe vendos të njëjtën letër te printeri, në shkallë
  100%, pa kokë dhe fund të faqes. Provo leximin e QR-së nga letra. Kërkesa e parë nga butoni
  Printo rezervon origjinalin, edhe kur dialogu mbyllet pa shtypje. Kërkesat pasuese dhe
  shtypja e drejtpërdrejtë nga shfletuesi shënohen si kopje. Shfletuesi nuk konfirmon daljen fizike.
- Pamja bazohet në [shtojcën e SEF](https://www.atk-ks.org/wp-content/uploads/2016/04/Kerkesat-Specifike-Teknike-dhe-Funksionale-per-Pajisjet-Elektronike-FiskaleSistemet-FiskaleSoftueret-Elektronike-Fiskale.pdf#page=80).
  Përdoret [stema e Kosovës nga Kuvendi, CC0](https://commons.wikimedia.org/wiki/File:Kosovo_symbol.svg)
  në të zezë me tekstin RKS MF. Konfirmo variantin grafik me ATK para prodhimit.

### Raportet e brendshme X dhe Z (8.2.1)

Te **Fiskalizimi → Raportet X / Z**, zgjidh arkën, mjedisin dhe datën e Kosovës.
X përmbledh kuponët e të gjitha pajisjeve të lidhura me atë arkë. Rifreskoje për gjendjen
aktuale. Z ruan gjendjen e lexuar vetëm një herë për atë kombinim. Numri rendor i Z është
i veçantë për çdo biznes dhe mjedis. Për lexim nevojiten lejet e leximit të arkës dhe
fiskalizimit. Për mbylljen nevojitet edhe leja e mbikëqyrësit për kthime.

Para mbylljes sinkronizo të gjitha pajisjet dhe kontrollo kuponët e refuzuar ose në pritje.
Shfletuesi kontrollon vetëm radhën e vet. Totali përfshin edhe kuponët e parealizuar në ATK
që janë postuar në libra. Hyrjet dhe daljet e tjera të arkës përfshihen një herë, pavarësisht
nga mjedisi i POS-it. Për krahasimin me paratë fizike përdor numërimin te turnet.

Z është raport i brendshëm pa vlerë fiskale. Ai nuk dërgon të dhëna në ATK, nuk mbyll turnin,
nuk ndalon shitjet dhe nuk fshin regjistrat. Zgjidh përsëri të njëjtën datë për të parë,
printuar ose shkarkuar mbylljen në PDF. Në rast ndryshimesh pas mbylljes, kontrollo X dhe
krahasoje me Z. Sinkronizimi i vonuar nuk e ndryshon dokumentin e ruajtur.

### Arka pa lidhje

Kur kompjuteri i arkës nuk arrin serverin (interneti ra, serveri u rindez), arka në **Fiskalizimi → Arka fiskale** nuk ndalet:

- Shitjet në pritje ruhen në IndexedDB me AES-GCM, çelës 256-bit të paeksportueshëm dhe IV të ri
  për çdo shkrim. Përdor HTTPS dhe shfletues me Web Crypto, IndexedDB dhe Web Locks. Kur hapet arka
  me leje lëshimi, shitjet e vjetra në localStorage hiqen vetëm pasi kopja e enkriptuar lexohet dhe verifikohet.
  Mbylli skedat e versionit të vjetër gjatë përditësimit. Në rast gabimi mos pastro të dhënat e faqes.
  Çelësi ruhet në të njëjtin profil shfletuesi. Skriptet me qasje në të njëjtën origjinë mund ta përdorin.
  Fshirja e profilit mund të humbasë shitjet e pasinkronizuara. Sinkronizimi kërkon arkën të hapur.
- Për çdo dërgim të kuponit të biznesit ditari regjistron nisjen dhe rezultatin me të njëjtin attemptId.
  Një nisje pa rezultat kërkon verifikim. Kontrollo numrin e kuponit në portal para ndërhyrjes manuale.
- Shitja ruhet me **kohën e saj** dhe blerësi merr **kupon të përkohshëm** (shkruan qartë
  "nuk është kupon fiskal"). Faqja tregon "Pa lidhje me serverin" dhe listën e shitjeve që presin.
- Kur lidhja kthehet, shitjet dërgohen vetë (edhe çdo 30 sekonda, ose me **Dërgo tani**) te `POST /fiscal/offline/sync`:
  secila bëhet kupon fiskal me kohën e shitjes, në libër, TVSH dhe magazinë në atë ditë, dhe shkon te ATK-ja si zakonisht.
  Kuponët shënohen "pa lidhje" te lista; ata që dërgohen pas **48 orëve** shënohen "me vonesë".
- **Pa dyfishime**: çdo shitje ka ID-në e vet (`client_id` i kuponit). Nëse shitja në fakt arriti, por përgjigjja humbi, ridërgimi
  kthen të njëjtin kupon. Shitja pa përgjigje brenda 15 sekondave trajtohet si pa lidhje.
- Shitja që serveri e refuzon (p.sh. s'ka stok, muaji i mbyllur, mbi 2.000 € me para në dorë) mbetet me arsyen: rregullohet
  shkaku dhe **Provo sërish**, ose **Hiq** (atëherë regjistrohet ndryshe).
- Faqja e arkës hapet edhe pa lidhje: puna në sfond (`apps/web/public/sw.js`, vetëm në prodhim) ruan skedarët e aplikacionit,
  faqen e Fiskalizimit dhe të dhënat që i duhen arkës (biznesi, pajisjet, artikujt). Kjo kujtesë fshihet kur përdoruesi del;
  shitjet që presin nuk fshihen (dalja paralajmëron).
- Rregullat në bazë (`drizzle/0045_fiscal_offline_rules.sql`): shitja pa lidhje lidhet me një kupon shitjeje të ri në të njëjtën
  pajisje dhe kohë, nuk ndryshohet e nuk fshihet; ID e shitjes nuk ndryshohet; kuponi me kohë të shkuar lejohet vetëm nga blloku
  rezervë ose nga arka pa lidhje.

Kujdes: kuponi i përkohshëm **nuk është kupon fiskal**. Nuk është verifikuar nëse ATK-ja e lejon shitjen me kupon të përkohshëm
dhe kuponin fiskal më vonë (për prishjet e arkës rregulli i njohur është blloku rezervë me letër), as nëse pranon kuponë me kohë
të vjetër. Sipas [nenit 44](https://apps.atk-ks.org/sefaplikimi/uploads/documents/87a43adf-6ee2-42e5-a5af-043c031f514f.pdf#page=37),
afati 48 orë nis me ndërprerjen e internetit. Shfletuesi përdor ndërprerjen e vërejtur ose, për të dhënat
e vjetra, kohën e shitjes. Kontrollo veçmas pranimin në ATK dhe rastet e njoftimit sipas paragrafëve 5–6.
Shitjet ruhen vetëm në atë shfletues:
pastrimi i të dhënave të shfletuesit para dërgimit i humb.

**Kontrolli personal i zhvilluesit (Faza 6)**

Nga Bizneset → SEF · Profili i zhvilluesit (`/sef`) përdor profilin personal për kontrollin
paraprak. Nëse ke kryer testimet, përdor të dhënat e emailit të provës së kaluar dhe
[verifiko rezultatin te ATK](https://apps.atk-ks.org/sefaplikimi/PreApplication/VerifyTests).
Data e provës shënohet nga përdoruesi. Profili nuk sinkronizohet me ATK.

- Migrimi 0073 krijon një profil për përdorues. Ruaj në mënyrë të sigurt dhe të qëndrueshme
  sekretin ekzistues `FISCAL_KEY_SECRET` (kur mungon përdoret `JWT_SECRET`). Ndryshimi
  i tij pa migrim e bën profilin e ruajtur të palexueshëm.
- Kontrolli gjeneron një CSR dhe katër kuponë në memorie me çelës të përkohshëm.
  Verifikon nënshkrimet, fushat, shumat dhe referencat e kthimit e anulimit kundrejt
  [modelit të kuponëve](https://github.com/fiskalizimi/pos-golang/blob/main/models.proto).
  Nuk regjistron pajisje, nuk dërgon te ATK dhe nuk krijon regjistrime në libra.
- ID e aplikimit dhe numri i fiskalizimit i përkasin provës personale. Mos i kopjo në
  profilin e klientit. Pranimi i tyre, regjistrimi i pajisjes dhe pranimi i kuponëve
  kërkojnë verifikim të veçantë në [portalin e ATK](https://apps.atk-ks.org/sefaplikimi/).

**Ritestimi personal në ATK Test (Faza 7)**

1. Te `/sef`, ruaj profilin personal dhe përdor një ID të lirë të POS-it për regjistrimin
   e parë këtu. Mos përdor ID të regjistruar me një çelës tjetër. Verifiko më parë
   [provën e kaluar](https://apps.atk-ks.org/sefaplikimi/PreApplication/VerifyTests).
2. Kopjo UUID të llogarisë nga “Konfigurimi në Railway”. Në API vendos
   `SEF_TEST_USER_ID=<UUID>`, `FISCAL_PROVIDER=sef-test` dhe `ATK_ALLOW_PROD=false`.
   Ky modalitet bllokon dërgimet fiskale të bizneseve. Mos e vendos në një shërbim
   që dërgon kuponë të bizneseve. Ruaj sekretin ekzistues të enkriptimit.
   Mos cakto adresë tjetër për `FISCAL_ATK_TEST_URL`.
3. Pas rinisjes hap përsëri profilin. Konfirmo regjistrimin, pastaj secilin nga
   katër kuponët. Çdo hap kontrollon më parë skenarin lokalisht. Vetëm regjistrimi
   dhe dërgimi i konfirmuar përdorin [API-në e testimit](https://github.com/fiskalizimi/pos-golang).
4. Nëse lidhja humbet, rifresko faqen për të lexuar rezultatin. Kur pranimi është i paqartë,
   kontrollo portalin para çdo veprimi. Ky POS bllokohet për të shmangur ridërgimin.
   Mos fshi profilin për të rifilluar. Një seri e plotë mund të përsëritet me të njëjtin
   çelës dhe numra të rinj. Historiku i shfaqur përmban pesë seritë e fundit të POS-it.
5. Kontrollo rezultatin në portal. Ky proces nuk dërgon aplikim për certifikim.

Për refuzimet e reja shfaqen hapi, statusi HTTP dhe një përmbledhje e sigurt kur arsyeja
njihet. Një 403 i përgjithshëm nuk vërteton se POS-i është i zënë. Mos publiko
identifikues personalë, çelësa, kode verifikimi apo kredenciale në raportet e gabimeve.

Migrimi 0074 krijon një numërues të përbashkët PostgreSQL për ritestimet personale në
këtë bazë, të nisur nga koha në milisekonda për të shmangur numrat e vegjël të provave
të kaluara. Refuzimet dhe ndërprerjet mund të lënë boshllëqe. Kthimet dhe anulimet
referojnë numrin e shitjes së pranuar, edhe kur ajo i paraprin migrimit. Ky numërues
nuk sinkronizohet me programe të tjera dhe nuk ndryshon kuponët e prodhimit.

**Hapat për kalimin te ATK për biznesin** (Fiskalizimi → Pajisjet dhe cilësimet):
1. Biznesi ka NUI numerik te të dhënat e biznesit; nga EDI merret **numri i fiskalizimit**, nga ATK **ID e aplikacionit**.
2. Në server: `FISCAL_KEY_STORE=aws-kms` me `AWS_REGION` dhe rol/kredenciale me `kms:CreateKey`, `kms:GetPublicKey`,
   `kms:Sign`, `kms:ScheduleKeyDeletion` (për prova mjafton `local`).
3. Zgjidh mjedisin **Test (ATK)**, shëno numrin e fiskalizimit dhe ID e aplikacionit, ruaj; shto pajisjen (dega, POS-i):
   ATK verifikon biznesin dhe nënshkruan CSR-në ("✓ cert.").
4. Te pajisja kliko **Prova me ATK**: lëshohen katër kuponë prove (shitje me dy norma TVSH dhe zbritje, kthimi i plotë i saj,
   shitje me kartelë, anulimi i saj) dhe tregohet përgjigjja e ATK-së për secilin. Përdor biznes prove.
   Krijohen regjistrime në libra dhe një proces i ndërprerë mund të lërë shitje të pakthyera.
   Nëse një hap refuzohet, mesazhi i ATK-së tregohet aty (p.sh. formati i zbritjes) dhe hapat e tjerë ndalen.
5. Pas certifikimit nga ATK: mjedisi **Prodhim (ATK)** dhe pajisje e re në prodhim (çelës i ri, certifikatë e re).

**Lista e provës në mjedisin test të ATK-së** (bëhet nga biznesi me kredencialet e tij; serveri duhet të arrijë
`fiskalizimi-test.atk-ks.org`). Për çdo hap ruaj përgjigjen e ATK-së (numrin e transaksionit ose gabimin):
- regjistrimi i pajisjes dhe certifikata (hapi 3); Prova me ATK (hapi 4) me të katër kuponët;
- një shitje me 18%, 8%, 0% dhe *i liruar* (kodi A) në të njëjtin kupon; një shitje me zbritje te rreshti (formati i `TotalDiscount`);
- kthimi i pjesshëm i një shitjeje; pagesë e përzier (para + kartelë);
- kupon nga blloku rezervë me kohë 1 ditë më të vjetër (a pranohet koha e vjetër) dhe shitje nga arka pa lidhje e dërguar pas disa orësh;
- ridërgimi pas ndërprerjes së rrjetit (kuponi në pritje dërgohet vetë dhe nuk dyfishohet);
- raporti ditor i një dite me kuponë të të gjitha llojeve, krahasuar me të dhënat në portalin e ATK-së.
Gabimet e ATK-së shfaqen te kuponi; kodi që duhet ndryshuar zakonisht është te `apps/api/src/fiscal/atk-protocol.ts`.

Kufizime të njohura: provuar vetëm me një ATK të rreme (në teste), jo ende me mjedisin test të ATK-së; softueri duhet
certifikuar nga ATK para përdorimit me kuponë të vërtetë. Në prodhim përdor `FISCAL_KEY_STORE=aws-kms`. Puna në sfond
supozon një instancë të API-së (me disa instanca, vetëm njëra duhet ta ketë `FISCAL_RESEND_ENABLED=true`).

### Pagat

Faqja **Pagat** mban punonjësit dhe listëpagesat mujore:

- **Punonjësit**: emri, numri personal (10 shifra, unik në biznes), pozita, paga bruto, IBAN, fillimi dhe largimi,
  punëdhënës primar ose sekondar. Punonjësi me paga nuk fshihet dhe numri i tij personal nuk ndryshon; largohet me datë.
- **Llogaritja** (`apps/api/src/payroll/payroll-rules.ts`, rregulla me datë fillimi, zbatohet ai në fuqi në datën e pagesës):
  kontributi bazë pensional 5% i punëtorit dhe 5% i punëdhënësit nga paga bruto; tatimi mbi pagën bruto pa kontributin e punëtorit,
  me shkallët mujore 0% deri 250 €, 8% deri 450 €, 10% mbi to (nga 23.08.2024; më parë 0 / 4 / 8 / 10%),
  ose 10% e sheshtë te punëdhënësi sekondar.
- **Listëpagesa**: zgjidh muajin, punonjësit që kanë qenë në punë atë muaj dalin me pagën e tyre (ndryshohet për muajin),
  llogaritja shfaqet menjëherë; postohet në ditën e fundit të muajit: Dr 5200 bruto, Dr 5210 pensioni i punëdhënësit,
  Cr 2300 neto, Cr 2310 tatimi, Cr 2320 kontributet. Një listëpagesë për muaj; anulimi bën storno dhe lejon rillogaritjen.
- Afati i deklarimit dhe pagesës: 15 i muajit pasues. **Deklarata CSV** ka për çdo punonjës numrin personal, bruton,
  kontributet, pagën e tatueshme, tatimin dhe neton, për t'u plotësuar në EDI. Listëpagesa dhe **fletëpagesat** printohen.
- Pagesa e neto-s, tatimit dhe kontributeve bëhet nga Banka ose Arka në 2300 / 2310 / 2320.
- Baza nuk lejon ndryshimin ose fshirjen e listëpagesës dhe të rreshtave; totalet dhe regjistrimi kontrollohen me rreshtat
  (`drizzle/0017_payroll_rules.sql`). Roli "Llogaritësi i pagave" menaxhon pagat dhe personelin.

[Personeli dhe portali i punonjësit](docs/personeli.md) mbulojnë orarin, pushimet, kontratat, ndryshimet në pagë dhe skedarin bankar.

### Inventari

Faqja **Inventari** mban artikujt dhe magazinat, dhe çdo lëvizje malli me sasi dhe vlerë:

- **Artikujt**: kodi, barkodi, emri, njësia, TVSH, çmimi i shitjes me TVSH, llogaria e stokut (13xx) dhe e të hyrave.
  Magazina kryesore krijohet vetë me artikullin e parë; magazina të tjera shtohen te **Magazinat**.
- **Lista nga Excel/CSV** (**Importo nga Excel**): shtyllat njihen nga titujt në çfarëdo radhe (Kodi, Barkodi, Emri, Njësia,
  TVSH, Çmimi, Aktiv; edhe "Emërtimi", "EAN", "Çmimi i shitjes" etj.). Së pari shfaqet parashikimi: të rinjtë, ndryshimet
  (çmimi i vjetër → i ri) dhe gabimet (barkod i dyfishtë ose i një artikulli tjetër, çmim/TVSH e pavlefshme), pastaj **Ruaj**.
  Ekzistuesit gjenden sipas kodit (ose barkodit kur s'ka kod) dhe ndryshojnë vetëm në fushat e plotësuara. Barkodet numerike
  të Excel-it lexohen pa notacion shkencor; CSV me `;`, `,` ose tab, UTF-8 ose Windows-1252; deri në 20.000 rreshta.
  **Shkarko listën (Excel)** jep të njëjtën tabelë: ndryshohen çmimet në Excel dhe ngarkohet sërish.
- **Kosto mesatare e ponderuar** për artikull (në të gjitha magazinat), sipas radhës së postimit. Dalja merr
  `vlera × sasia / sasia gjithsej`; kur del e gjithë sasia, del e gjithë vlera, kështu nuk mbeten cent.
- **Faturat**: në rreshtin e faturës zgjidhet artikulli (plotëson përshkrimin, njësinë, llogarinë dhe te shitja çmimin pa TVSH)
  dhe, nëse ka disa, magazina. Blerja fut mallin me vlerën neto të rreshtit (ose me totalin kur biznesi nuk ka TVSH) dhe
  nuk bën regjistrim të veçantë: fatura e debiton tashmë 1300. Shitja nxjerr mallin me koston: Dr 5100, Cr 1300.
  Anulimi i faturës anulon edhe dokumentin e magazinës.
- **Kuponët fiskalë**: në POS artikulli gjendet me barkod, kod ose emër; shitja nxjerr mallin nga magazina e pajisjes ose nga magazina kryesore (Dr 5100).
- **Dokumentet me dorë** (`MG-VVVV-NNNN`): hyrje kundrejt një llogarie (p.sh. 4900, kapitali), dalje (p.sh. 5900),
  transferim mes magazinave (pa regjistrim kontabël), inventarizim: diferencat dalin si mungesë (Dr 5900) ose tepricë (Cr 4900).
- **Gjendja** në një datë, me koston mesatare dhe vlerën, krahasohet me saldot e llogarive 13xx në librin kryesor.
  **Kartela e artikullit** tregon çdo lëvizje me gjendjen pas saj.
- Baza nuk lejon stok negativ në asnjë ditë dhe magazinë (edhe për lëvizje me datë të vjetër), ndryshimin e lëvizjeve,
  ose një regjistrim që nuk përputhet me vlerën e lëvizjeve (`drizzle/0019_inventory_rules.sql`). Anulimi kthen saktë
  lëvizjet; një dokument që shtoi mall nuk anulohet nëse artikulli ka dalje pas tij.

Kufizime: dogana dhe transporti të regjistruar jashtë faturës së mallit nuk shpërndahen automatikisht në koston e artikujve, dhe gjendja fillestare
në 1300 nuk ka lëvizje magazine. Për këto, kontrolli me librin kryesor tregon diferencën. Stokun fillestar fute me
një hyrje në magazinë sipas artikujve (kundrejt një llogarie kapitali 3xxx), jo si saldo të 1300 te Gjendja fillestare. Kosto mesatare llogaritet sipas radhës së postimit, jo sipas datës.
Shih [inventarin e avancuar](docs/inventari-avancuar.md) për magazinën sipas POS-it, FIFO, njësitë, seritë dhe skadencat. [Furnizimi](docs/furnizimi.md) përfshin historikun e çmimeve sipas furnitorit.

### Asetet fikse

Faqja **Kontabiliteti → Asetet fikse** ka tre skeda:

- **Regjistri** (`AF-0001`, …): emri, llogaria (16xx), data e blerjes, kosto, vlera e mbetur, jeta në muaj, muaji i parë
  i amortizimit (i paracaktuar: muaji pas blerjes) dhe kategoria tatimore me normën. Kosto hyn në llogari nga fatura e
  blerjes, importi ose gjendja fillestare; regjistri nuk e poston blerjen sërish. Për asetet e viteve të kaluara shënohet
  amortizimi i akumuluar në gjendjen fillestare dhe muajt që kanë mbetur. Regjistri krahasohet me saldot e 16xx dhe 1690.
- **Amortizimi mujor**: linear, një regjistrim në ditën e fundit të muajit (Dr 5500 / Cr 1690). Shuma llogaritet mbi
  amortizimin kumulativ të rrumbullakosur, kështu muaji i fundit mbyll saktë vlerën. Muajt e papostuar kapen automatikisht.
  Anulohet vetëm amortizimi i fundit, me storno.
- **Nxjerrja nga përdorimi**: postohet amortizimi deri në muajin e nxjerrjes, pastaj Dr 1690 i akumuluari, Dr 5900 vlera neto
  e mbetur, Cr 16xx kosto. Të hyrat nga shitja faturohen veç (4900). Nuk kthehet.
- **Amortizimi tatimor** për vitin: kosto × norma × muajt e mbajtjes / 12, nga muaji i blerjes, deri te kosto; krahasohet
  me amortizimin në libër. Normat e paracaktuara (ndërtesat 5%, makineritë 10%, automjetet, kompjuterët, mobiljet 20%)
  ndryshohen për çdo aset dhe duhen verifikuar me ligjin në fuqi.

Baza (`drizzle/0025_fixed_assets_rules.sql`) nuk lejon: ndryshimin e kostos, jetës ose fillimit pasi aseti ka amortizim,
ndryshimin e asetit të nxjerrë, fshirjen e asetit me amortizim, ndryshimin ose fshirjen e amortizimit (vetëm anulim me storno),
rreshta të shtuar më vonë, amortizim mbi vlerën e amortizueshme ose dy herë për të njëjtin muaj, dhe një regjistrim
që nuk përputhet me rreshtat.

Ende jo: metoda degresive, rivlerësimi, amortizimi tatimor me grupe (pool), lidhja automatike me rreshtin e faturës.

### Eksporti në Excel dhe PDF

Butonat **Excel** dhe **PDF** janë te bilanci provues, pasqyra e të ardhurave, bilanci i gjendjes, kartela e llogarisë
dhe e partnerit, mosha e borxheve, TVSH-ja e muajit (përmbledhja dhe të dy librat), regjistri i aseteve dhe amortizimi tatimor.
Shkarkohet raporti me filtrat që janë në ekran: `GET /businesses/:id/exports/<raporti>?format=xlsx|pdf&…`.

- **Excel**: shumat janë numra të vërtetë (me format `#,##0.00`) dhe datat janë data, që të mblidhen dhe filtrohen;
  koka e tabelës mbetet e ngrirë; TVSH-ja ka një fletë për përmbledhjen dhe secilin libër.
- **PDF**: A4 (i shtrirë për tabelat e gjera), me biznesin, NUI-n dhe periudhën lart, kokën e tabelës në çdo faqe,
  dhe datën e gjenerimit e "Faqja x nga y" poshtë.
- Lejet janë të njëjta me raportin në ekran (`reports.read`, për asetet `assets.read`).

## Si ta nisësh lokalisht

> Në një server testimi (Docker + HTTPS automatik): shih [`deploy/README.md`](deploy/README.md).

Kërkesat: Node.js 22+, pnpm 10+, Docker (ose PostgreSQL 16 lokal).

```bash
pnpm install
pnpm db:up                      # PostgreSQL dhe Redis në Docker
cp apps/api/.env.example apps/api/.env
pnpm db:migrate                 # krijon tabelat, RLS, rolet dhe kategoritë
pnpm dev                        # API në :4000, web në :3000
```

Hap http://localhost:3000/register, krijo zyrën, pastaj shto biznesin e parë.

### Kthimet nga blerësit (nota krediti)

Kur blerësi kthen mallin ose merr zbritje pas faturës, fatura e lëshuar nuk ndryshohet: lëshohet një **notë krediti**
(`NK-2026-0001`, seri e veçantë pa boshllëqe) për faturën origjinale, nga butoni **Kthim / notë krediti** te fatura.
Lista është te Shitjet → Kthimet (nota krediti).

- Nota merr rreshtat e faturës: llogarinë e të hyrave, normën e TVSH-së, artikullin dhe zbritjen e rreshtit. Për **kthim malli**
  zgjidhet sasia që kthehet (jo më shumë se ç'është shitur dhe kthyer më parë); për **zbritje** zgjidhet sasia dhe shuma për njësi
  (jo më e lartë se çmimi i faturës). Gjithsej notat nuk kalojnë vlerën e asnjë rreshti.
- Regjistrimi: Dt të hyrat (neto) dhe Dt 2200 TVSH / Kr 1200 Klientët sa borxhi i mbetur i faturës, dhe Kr **2120 Detyrimet
  për kthime klientëve** për pjesën që e kalon (fatura ishte paguar). Pjesa në 1200 regjistrohet si pagesë e faturës
  ("me notë krediti"), kështu borxhet, mosha e borxheve, kujtesat dhe kartela e klientit përditësohen. Kthimi i parave paguhet
  me mandat arke ose dalje bankare në llogarinë 2120.
- **TVSH**: nota hyn në librin e shitjeve me minus në muajin e datës së saj (ul bazën dhe TVSH-në dalëse të atij muaji);
  muaji i faturës origjinale nuk ndryshon. Anulimi i notës e kthen me plus në muajin e anulimit.
- **Magazina**: malli i kthyer hyn me koston me të cilën doli me faturën (Dt 13xx / Kr 5100), në magazinën e shitjes ose në
  një tjetër të zgjedhur.
- Nota nuk ndryshon dhe nuk fshihet; anulimi bën storno, heq uljen e borxhit dhe anulon kthimin në magazinë. Fatura me
  nota krediti të lëshuara nuk anulohet. Leja: `invoices.issue` për lëshim/anulim, `invoices.read` për shikim.
- Rregullat zbatohen edhe nga baza (`drizzle/0027_credit_notes_rules.sql`).
- Kthimet e blerësve që paguan me kupon fiskal bëhen me kupon kthimi te Fiskalizimi (shih më lart), jo me notë krediti.

### Kthimet te furnitorët (nota krediti e furnitorit)

Kur i kthen mallin furnitorit ose ai jep zbritje pas faturës, regjistrohet te fatura e blerjes (butoni **Notë krediti
nga furnitori**). Lista është te Blerjet → Kthimet te furnitorët.

- **Dokumenti ynë**: çdo kthim/zbritje merr numrin tonë **KF-2026-0001** (seri pa boshllëqe për vit, nga baza), si dokumenti
  "Kthim malli te furnitori" që lëshon vetë blerësi. **Numri i notës së furnitorit** është opsional: kur jepet, ruhen të dy
  (i njëjti numër nga i njëjti furnitor refuzohet) dhe librat e TVSH-së përdorin numrin e furnitorit; pa të, numrin KF.
  Cilën praktikë pranon ATK për zbritjen e TVSH-së, ta konfirmojë kontabilisti.
- **Dokumenti** (ekran, printim dhe **PDF** A4 horizontal): Nr. dok., numri i faturës, viti, data, **data e validimit** (koha e
  regjistrimit), furnitori me NUI/TVSH, kolonat Shifra, Përshkrimi, Njësia, Sasia (me minus kur kthehet malli), Çmimi, Rab %,
  Rab €, **Ekstra rabat %**, Vlera e ekstra rabatit, Kosto (vlera pa TVSH / sasia), Vlera pa TVSH, TVSH %, TVSH €, Vlera me
  TVSH, rreshti i totaleve, **Kalkuloi** (kush e regjistroi), **Kontrolloi**, vendi për vulën dhe "Pranoi (furnitori)".
- **Rabati ekstra** shënohet për rresht te forma (p.sh. 3%) dhe zbatohet pas zbritjes së faturës: neto = sasia × çmimi ×
  (1 − rabati) × (1 − rabati ekstra).
- **Email**: **Dërgo me email** dërgon PDF-në te furnitori (ose klienti për notat e shitjes), me historik dhe auditim.

- Rreshtat, kufijtë e sasisë/vlerës dhe anulimi si te notat e shitjes.
- Regjistrimi: Dt **2100** Furnitorët sa borxhi i mbetur i faturës (pagesë "me notë krediti") dhe Dt **1210 Të arkëtueshme
  nga furnitorët për kthime** për pjesën që e kalon (fatura ishte paguar; kur furnitori i kthen paratë, regjistrohen te
  Arka ose Banka në 1210) / Kr llogaria e rreshtit (neto; me TVSH kur biznesi nuk e zbret) dhe Kr **1400** TVSH e zbritshme.
- **TVSH**: nota hyn në librin e blerjeve me minus në muajin e datës së saj (ul TVSH-në e zbritshme të atij muaji).
- **Magazina**: malli i kthyer del nga magazina e blerjes (ose e zgjedhura) me **koston mesatare**; llogaria e stokut kreditohet
  sa kjo vlerë dhe diferenca me shumën e notës shkon në 5100. Zbritja pa kthim malli për artikujt e stokut shkon në 5100,
  që stoku të mbetet i barabartë me 13xx.

### Të dhëna demo

```bash
pnpm db:seed
```

Krijon zyrën "Zyra e Kontabilitetit Demo" me pesë biznese dhe veprimtari nga 1 janari i vitit aktual deri sot. Hyrja: `demo@kontabilist.test` / `demo-kontabilist`.

- **Market Dardania Sh.p.k.** (pakicë, TVSH): 10 artikuj në dy magazina, blerje dhe shitje me faturë çdo muaj, transferime, mall i skaduar, inventarizim, import nga Italia me deklaratë doganore (makina e kafesë në regjistrin e aseteve, e amortizuar çdo muaj), 3 punonjës, ekstrakti bankar i vitit i përputhur me faturat, pagat, TVSH-në dhe tarifat, mandate arke, derdhje në bankë, kuponë fiskalë të sotëm dhe një kupon kthimi, një kthim malli dhe një zbritje pas faturës me nota krediti (kthimi i parave nga arka), një kthim te furnitori (paratë kthehen në arkë), dy lëvizje pa përputhje dhe dy drafte.
- **Studio Arkitekture Bardhi** (shërbime, TVSH): fatura shërbimesh, qira, licenca, 3 punonjës, banka, tre asete fikse (dy nga gjendja fillestare, një laptop i blerë në mars) me amortizimin mujor.
- **Berberi Ardi** (individual, pa TVSH): vetëm arkë, me tërheqje të pronarit.
- **Ndërtimi Dukagjini Sh.p.k.** (ndërtim, TVSH): shkolla SH-01 me preventiv 8 pozicionesh dhe situacione mujore (e fundit në draft), shtëpia SHT-02, pagat dhe nënkontraktori i kulmit sipas projektit.
- **Furra Dukagjini Sh.p.k.** (prodhim, TVSH): normat e bukës dhe kroasantëve, 18 prodhime, receta e sanduiçit dhe llogaria e POS-it e lidhur me bankën provë (lëvizjet e 45 ditëve të fundit vijnë vetë).

Kthimi te furnitori në Market është dokument KF me rabat ekstra 3%, i dërguar me email. Veçoritë e reja në demo: te Market një faturë e dërguar me email, një turn i mbyllur me mungesë 0,40 € dhe një turn i hapur
pasdite; te Studio skanimi i faturës së laptopit dhe garancia e asetit si bashkëngjitje, dhe klienti gjerman
"Architekturbüro Weber GmbH" me faturë shërbimi 0% (kutia [10a] në EDI).

Krijohen edhe përdoruesit e bizneseve (fjalëkalimi `demo-kontabilist`): `pronari@market-dardania.test` (pronari: raportet dhe portali i dokumenteve), `arka@market-dardania.test` (arkëtarja: vetëm shitja dhe turni i pasdites), `mbikeqyresi@market-dardania.test` (mbikëqyrësi i arkave: kthimet, barazimet, derdhja në bankë), `blerta@studio-bardhi.test` (pronarja e studios), `kryesori@zyra-demo.test` (kontabilistja kryesore e Market Dardania: menaxhon edhe përdoruesit, jo qasjen e vet) dhe `kontabilisti@zyra-demo.test` (kontabilisti i Market Dardania) dhe `kryesori.studio@zyra-demo.test` (kontabilistja kryesore e Studio Bardhi), plus dy ftesa në pritje (njëra e dërguar nga kontabilistja kryesore). Te Market Dardania zyra ka kërkuar dokumentet e muajit të kaluar: pronari ka ngarkuar ekstraktin (i përpunuar), një faturë të regjistruar si blerje HP-77, një foto të refuzuar dhe një faturë të re që pret.

Disa klientë paguajnë me vonesë, ndaj ka borxhe të vonuara dhe kujtesa (vetëm të regjistruara, pa u dërguar). Muajt deri dy muaj më parë mbyllen. Gjithçka kalon përmes API-së, me të njëjtat rregulla si në përdorim. Nëse përdoruesi demo ekziston, skripti ndalon; për një kopje tjetër: `DEMO_EMAIL=demo2@kontabilist.test pnpm db:seed`.

## Testet

```bash
pnpm --filter @kontabilist/api test
```

Testet krijojnë bazën `kontabilist_test` nga e para dhe kontrollojnë: kyçjen, krijimin e biznesit,
balancimin, llogaritë e grupit, storno, mbylljen e periudhës, ndarjen mes zyrave (RLS) dhe lejet e roleve,
si dhe faturat (totalet me TVSH, numërimin, regjistrimet kontabël, anulimin, pandryshueshmërinë)
TVSH-në (librat mujorë, anulimet në muaj tjetër, kontrolli me librin kryesor, CSV), importin
bankën (importi CSV/CAMT pa dyfishime, sugjerimet, pagesat e pjesshme dhe për disa fatura, storno, lejet)
gjendjen fillestare (balancimi, faturat fillestare dhe numërimi, rihapja, pagesat, data) arkën
(numërimi i mandateve, pagesat e faturave, saldo jo negative, anulimi, libri i arkës, rolet) raportet
(bilanci dhe rezultati i viteve, krahasimi me vitin e kaluar, kartelat, mosha e borxheve e barazuar me librin) dhe mbylljen e vitit
(radha e viteve, draftet, regjistrimi në 3200, bllokimi i postimeve, rihapja, rregullat e bazës, lejet) dhe fiskalizimin
(TVSH nga çmimet, Protobuf dhe nënshkrimi, CSR, regjistrimi dhe dërgimi te një ATK e rreme, kuponët në pritje dhe të refuzuar,
anulimi, libri i shitjeve, raporti ditor, rregullat e bazës, lejet) dhe pagat (shkallët e tatimit, punëdhënësi sekondar,
regjistrimi kontabël, një listëpagesë për muaj, anulimi në muaj të mbyllur, deklarata CSV, rregullat e bazës, rolet) dhe inventarin
(kosto mesatare, blerja dhe shitja me faturë e kupon, stoku jo negativ edhe për data të vjetra, transferimi, inventarizimi,
anulimet, gjendja e barazuar me 13xx, rregullat e bazës, lejet) dhe panelin (shifrat mujore dhe vjetore, borxhet e vonuara,
afatet e TVSH-së dhe pagave, detyrat, paneli i zyrës, pjesët sipas rolit) dhe kujtesat me email (hapat, grupimi sipas klientit,
ditët e qetësisë, kujtesa me dorë, SMTP i vërtetë dhe dështimi, rregullat e bazës, njoftimet për afatet) dhe asetet fikse
(plani linear dhe rrumbullakimi, kapja e muajve, një amortizim për muaj, anulimi i të fundit, nxjerrja nga përdorimi,
amortizimi tatimor, barazimi me 16xx/1690, rregullat e bazës, lejet) dhe eksportin (Excel me numra dhe data të vërteta,
disa fletë, PDF për çdo raport, emrat e skedarëve, lejet) dhe notat e kreditit (TVSH me minus në muajin e notës, kompensimi me
faturën dhe kthimi në 2120, kthimi në magazinë me koston e shitjes, kufijtë e sasisë dhe vlerës, anulimi, rregullat e bazës, lejet) dhe notat e furnitorëve
(numri i furnitorit, 2100/1400/1210, dalja me koston mesatare dhe diferenca në 5100, libri i blerjeve, anulimi, stoku = 13xx)
dhe kthimet në arkën fiskale (CouponType Return me referencë, sasia e mbetur, kthimi në kartelë te 1260, malli me koston e shitjes,
raporti ditor dhe libri me minus, shitja me kthime nuk anulohet) dhe zbritjet në kupon (TotalDiscount te ATK, kthimi pas zbritjes),
ridërgimin në sfond dhe çelësat në AWS KMS (një KMS e rreme me ECDSA P-256: nënshkrimi i digest-it, CSR, fshirja e çelësit të papërdorur)
dhe verifikimin me dy hapa (shembujt e RFC 6238, kodi i përdorur dy herë, kodet rezervë, bllokimi pas 5 gabimeve, tokeni i hapit të dytë
që s'është sesion, kërkesa e zyrës dhe sesioni i kufizuar) dhe kufirin 2.000 € (data e hyrjes në fuqi, e njëjta ditë, ndarja e faturës, kuponi fiskal) dhe tatimin në burim (llogaritja
nga baza pa TVSH, 2100/2330, pagesa e mbetur, pandryshueshmëria në bazë, anulimi, deklarata mujore dhe lista vjetore, CSV, afati në panel) dhe parapagimet tremujore
(afatet, TAK dhe TAP, 3% / 9% me minimum, 110% e vitit të kaluar, fitimi i vërtetë minus këstet, radha, Dt 1510 / Kr 2400,
kësti 0, anulimi me storno edhe në muaj të mbyllur, rregullat e bazës, paneli) dhe deklaratën vjetore (humbja
që bartet, rregullimet dhe kufiri 1%, humbjet deri në 4 vjet, Dt 5800 / Kr 1510 / Kr 2400, teprica, këstet që ngrijnë, anulimi
dhe ridorëzimi, TAP me shkallët, regjimi sipas qarkullimit, rregullat e bazës, paneli) dhe bllokun rezervë (vargu dhe
mbivendosja e serive, arka e bllokuar gjatë ndërprerjes, kuponi me kohën dhe datën e letrës në libër dhe magazinë, numri i dyfishtë
ose jashtë vargut, koha jashtë ndërprerjes, kuponi i prishur dhe vrimat, mbyllja e ndërprerjes, rregullat e bazës, paneli) dhe arkën
pa lidhje (kuponi me kohën e shitjes dhe radha sipas kohës, e vonuara pas 48 orëve, ridërgimi pa kupon të dytë, shitja që arriti
online por përgjigjja humbi, një gabim nuk ndal të tjerat, koha në të ardhmen, rregullat e bazës) dhe të dhënat e biznesit me
deklaratat (forma juridike dhe auditimi, data e regjistrimit në TVSH për shitjet dhe blerjet, rreshti i pazbritshëm 1400/kosto,
0% ndaj të liruarave në libra dhe CSV, nota e furnitorit për rreshtin e pazbritshëm, teprica nga librat dhe nga deklarata,
rimbursimi, ndryshimi pas dorëzimit, teprica nga programi i vjetër, tatimi në burim dhe pagat, rregullat e bazës, lejet,
çregjistrimi dhe rikthimi në TVSH) dhe skedarët për EDI (kodet e NUI-së, notat në librin tjetër, investimet, eksporti
[11]/[10a], formulari i barazuar me përmbledhjen), gjurmët e veprimeve dhe kyçjet (filtrat, lejet, kyçjet e zyrës),
PDF-në dhe email-in e faturës, turnet e arkës (mungesa në 5900, teprica në 4900, një turn i hapur), rrjedhën e parasë dhe
ndryshimet në kapital (barazimi me 11xx dhe me bilancin) dhe bashkëngjitjet (lloji nga përmbajtja, lejet, heqja e butë) dhe dokumentin e kthimit
te furnitori (numri KF dhe numri opsional i furnitorit, rabati ekstra me shifrat e një dokumenti të vërtetë, PDF, email, rregullat e bazës)
dhe portalin e klientit (kërkesat e muajit, ngarkimi dhe dyfishimet, regjistrimi si faturë me bashkëngjitje, refuzimi dhe tërheqja,
rihapja e kërkesës, pronari pa qasje në regjistrimet kontabël, ndarja mes bizneseve, rregullat e bazës) dhe kalendarin e afateve
(përsëritjet në fund të muajit, statusi nga deklaratat, afatet e veta dhe "kryer" sipas datës, lidhja .ics me kujtesat, njoftimet sipas ditëve)
dhe leximin e faturave (shumat në formate të ndryshme, dy norma TVSH-je, blerësi i anashkaluar, PDF me tekst dhe foto me OCR,
furnitori sipas NUI-së, llogaria e zakonshme, fatura e dyfishtë, lejet, kthimi te leximi lokal kur Claude s'arrihet) dhe fazën 4: analitikën, projektet dhe situacionet, prodhimin dhe recetat,
e-faturën UBL (rregullat EN 16931, nota e kreditit, leximi i XML-së së furnitorit, email-i me XML) dhe lidhjet me bankat
(MT940, banka provë pa dyfishime, NextGenPSD2 kundër një banke të rreme: faqet, pëlqimi që skadon dhe ripërtëritja).

## Shënime

- API lidhet si rol pa privilegje (`kontabilist_app`), kështu RLS zbatohet gjithmonë.
  Migrimet ekzekutohen si pronar i bazës (`DATABASE_ADMIN_URL`).
- Në prodhim ndrysho fjalëkalimin e `kontabilist_app` dhe `JWT_SECRET`.
- Plani kontabël në `apps/api/src/ledger/chart-template.ts` është pikënisje dhe duhet rishikuar nga një kontabilist.
- API e kërkon TypeScript 6 sepse Nest CLI ende nuk punon me TypeScript 7.

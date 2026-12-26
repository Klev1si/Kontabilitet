# Faza 8 — Auditimi teknik i SEF

## 8.9 — Kontrolli teknik i brendshëm, 26 dhjetor 2026

Gjendja e provave për versionin `cf25aed` dhe korrigjimin e ndarjes së porosive `c5ac623`.

| Fusha | Rezultati | Prova e hapur |
| --- | --- | --- |
| 8.6 · Rimëkëmbja | PostgreSQL i përkohshëm. Dy ridërgime paralele pas pranimit kthyen të njëjtin kupon, me një dalje stoku dhe një rresht offline. Chrome kaloi provën me dy skeda. | Ndërprerja reale në pajisje dhe përgjigjja e humbur e ATK-së. |
| 8.7 · Letra | Chrome në 203 dpi të simuluar. QR u lexua drejt për 58 dhe 100 mm, në 90° për 76 dhe 80 mm. | Printimi fizik, matja, skanimi dhe krahasimi i çmimit në portal. |
| 8.8 · Rakordimi | Testet lokale dalluan kuponët e munguar, shtesë, në pritje dhe të dyfishuar, si dhe ndryshimin e një shifre në transaksionin 20-shifror. | Të krahasohet një ditë reale e ATK Test me të gjitha pajisjet e biznesit. |
| Gastronomia | Kontrolli i qasjes, transferimi, pagesa e pjesshme, recetat, raportet, rezervimet dhe QR u provuan në API. Pas korrigjimit, anulimi i pjesës së papaguar la aktive sasinë e paguar në kuzhinë. | NFC, printerët fizikë dhe prova me dy pajisje në rrjetin e lokalit. |

### Riprodhimi

- Në `apps/api` përdor vetëm PostgreSQL të izoluar. Konfigurimi i testeve rikrijon bazën `kontabilist_test`. Ekzekuto `node node_modules/vitest/vitest.mjs run test/dining.e2e.ts test/fiscal test/sef src/fiscal`. Kaluan 71 teste në 11 skedarë. Pas korrigjimit G5 u riprovua `test/dining.e2e.ts`.
- Nga rrënja ekzekuto `node --experimental-strip-types --test apps/web/sef-compare.test.mjs`. Krahasimi ruan numrat e transaksioneve si tekst dhe përdor centë të plotë.
- Me aplikacionin lokal të ndërtuar, Chrome, playwright-core dhe esbuild, ekzekuto `node deploy/check-dining.cjs`, `node deploy/check-sef-paper.cjs` dhe `node deploy/check-offline-pos.cjs`. Këto prova përdorin shërbime të simuluara.

### Regjistrimi i provave

Te prova e printerit hap **Regjistro provën fizike** dhe shkarko JSON për secilën gjerësi. Shëno vetëm kontrollet e kryera. Ruaj veçmas pajisjen, datën, versionin dhe provat e anonimizuara të portalit. Skedari mbetet lokal.

Te raporti i kontrollit zgjidh **Test** dhe të njëjtën datë në të dy fushat. Hap **Krahaso me portalin e ATK-së**. Fut nga një rresht pa kokë për çdo kupon të biznesit. Formati i brendshëm është `kupon;transaksion;shumë`, p.sh. `123;456789;7.50`. Për kthime dhe anulime përdor vlerë negative. Ruaj numrin e plotë të transaksionit. Lejohet edhe ndarja me tab. Nuk kryhet import automatik nga portali.

Shenja L tregon rresht të palexueshëm. Shenja # tregon kupon për kontroll. Shfaqen 50 mospërputhjet e para. Krahaso edhe statuset, normat e TVSH-së dhe raportet e mbylljes për të njëjtën periudhë. Mos rilësho kupon kur përgjigjja është e paqartë.

### Faza 9 — Në pritje

Nuk janë verifikuar rezultatet fizike, të dhënat e portalit, miratimi i ATK-së ose kredencialet e biznesit. Mbyllja e auditimit dhe aktivizimi fiskal në prodhim mbeten të hapura. Publikimi i aplikacionit në Railway nuk e vërteton certifikimin. Mos ruaj në Git kredenciale, çelësa privatë ose kuponë realë.

## 8.6 në zhvillim — Letra termike, QR dhe rikuperimi

Te **Fiskalizimi → Pajisjet dhe cilësimet → Provo printerin dhe kodin QR**, zgjidh
58, 76, 80 ose 100 mm. Shfletuesi e mban zgjedhjen për kuponët fiskalë te
`pos.paper.mm`. Pa zgjedhje përdoret 80 mm. Fleta e provës nuk hap shitje,
nuk regjistron printim kuponi dhe nuk dërgon të dhëna në ATK.

- `deploy/check-sef-paper.cjs` lexon me ZXing pikselët e QR-së nën stilet e printimit
  në Chrome me dendësi të simuluar 203 dpi. Krahason tërë tekstin me vlerën sintetike.
  Në provën lokale leximi kaloi drejt për fletën e provës dhe kuponët 58 e 100 mm.
  Për kuponët 76 dhe 80 mm u desh rrotullim 90°. Këto rezultate nuk vërtetojnë leximin nga letra.
- `deploy/check-offline-pos.cjs` simulon humbjen e përgjigjes pas pranimit të shitjes.
  Pas rifreskimit, dy skeda provojnë njëkohësisht. Kontrollohen një ridërgim i vetëm,
  ruajtja e ID-së dhe e kohëve, përgjigjja me kuponin ekzistues dhe zbrazja e radhës.
  Serveri është i simuluar. Kjo provë nuk kontrollon regjistrimin real në bazë.

**Për provën fizike**, për secilin printer shëno modelin, rezolucionin, pajisjen,
shfletuesin dhe gjerësinë. Printo në 100% me margjina zero. Mat vijën 40 mm,
kontrollo skajet dhe shkronjat dhe skano me telefon drejt dhe në 90°.
Kontrollo fillimin `KLEMORA-TEST-86` dhe fundin `END-86`. Regjistro çdo prerje ose
dështim. Veçmas provo një kupon të ATK Test dhe krahasoje me portalin.

## 8.5 — Gjuhët e arkës, raportet dhe puna pa lidhje

Zgjedhja Shqip / Srpski (latinica) përdoret te shitja, lista e kuponëve, konfirmimi i anulimit,
formulari i kthimit dhe lidhjet me kuponin origjinal. Ruhet në shfletues te `pos.language`.
Teksti i kuponit fiskal të printuar dhe arsyeja e shkruar nga operatori mbeten siç janë.
Raporti ditor dhe raporti i kontrollit ndjekin gjuhën e zgjedhur, përfshirë printimin nga shfletuesi.
Te X/Z ndërrohen komandat, përmbledhja dhe konfirmimi i mbylljes. Dokumenti X/Z, PDF dhe CSV mbeten në shqip.
Gjuha e arkës përdoret edhe për formularin e pajisjes, gjendjen e certifikatës, historikun e
dërgimeve, formularin e eksportit dhe radhën lokale. Kuponi i përkohshëm shënohet si jofiskal
në gjuhën e zgjedhur. Mesazhet e panjohura të serverit shfaqen në origjinal.

Për provën në simulim përdor dy shitje të veçanta dhe një operator me leje kthimi.

1. Nga një shitje me tri njësi me kartelë kthe një njësi. Hape sërish kthimin dhe zgjidh «të gjitha».
   Kalo në serbisht. Kontrollo që sasia të jetë 2, mënyra «Kartica» dhe shuma të mos ndryshojë.
   Rifresko pas lëshimit dhe verifiko gjuhën dhe lidhjen me kuponin origjinal.
2. Për shitjen tjetër zgjidh «Poništi». Provo një arsye bosh dhe pastaj ndërprit konfirmimin
   me një arsye të vlefshme. Asnjëri veprim nuk duhet të krijojë kupon. Konfirmo një herë
   dhe krahaso referencën dhe arsyen me origjinalin dhe tekstin e futur.
3. Ndërro gjuhën te raporti ditor dhe te raporti i kontrollit. Krahaso datat, totalet, pagesat
   dhe numrat e kuponëve në paralajmërime. Te X/Z ndërprit konfirmimin e mbylljes dhe verifiko
   që nuk është krijuar Z.
4. Me leje për menaxhimin e pajisjeve, hap formularin në simulim. Vendos një emër dhe një vend,
   ndërro gjuhën dhe kontrollo të dyja fushat dhe mjedisin. Mbylle pa regjistruar pajisjen.
5. Në një pajisje prove shkëput lidhjen dhe prit konfirmimin e ruajtjes së shitjes. Ndërro gjuhën
   dhe krahaso numrin e përkohshëm, totalin dhe pagesën. Kontrollo paralajmërimin jofiskal.
   Për një shitje të refuzuar, anulo dialogun «Ukloni» dhe verifiko që shitja mbetet në radhë.
   Rikthe lidhjen dhe krahaso shitjet e pranuara me kuponët e lëshuar.

## Përditësim 8.4

Matrica më poshtë përshkruan gjendjen në fillim të fazës 8. Që atëherë janë shtuar radha lokale e enkriptuar,
gjurmët e dërgimit, arsyeja e anulimit, printimi i origjinalit dhe kopjes, kontrollet e certifikatave dhe historiku.

- [Ndryshimi i 22 qershorit 2026](https://apps.atk-ks.org/sefaplikimi/uploads/documents/4994a4cd-75c8-46fd-bb7c-d541e4aa0e40.pdf),
  nenet 2–3, lejon të paktën një ambient instalimi dhe parashikon eksport sipas kërkesës së autoritetit.
  Eksporti i shtuar përdor CSV. Vërtetimi i kërkesës dhe dorëzimi bëhen nga personi përgjegjës.
- [Tabela e ATK-së](https://apps.atk-ks.org/sefaplikimi/uploads/documents/1d551126-ea39-49eb-8b89-6e0deb6e117f.docx)
  përmban 31 njësi dhe 53 kategori. ID 8 dhe 36 kanë kodin PM. Dallimi mbahet në bazë.
  Verifiko në ATK Test interpretimin e fushës Unit për njësitë e reja. Për copë ruhet vlera e testuar më parë.
- [Specifikimet, f. 43–49](https://apps.atk-ks.org/sefaplikimi/uploads/documents/150ab6cc-084f-490d-b5fc-d8639d0287dc.pdf#page=43).
  Printimi përdor degën, NUI dhe POS si ID SEF. Kodi i operatorit është ende i brendshëm.
  Mos improvizo kodin e certifikimit ose identifikuesin e zhvilluesit. Kërko konfirmim të hartëzimit nga ATK.
  Mbeten prova fizike, verifikimi i çmimit në portal dhe mbulimi shumëgjuhësh jashtë shitjes.
- [UA MF 01/2026, nenet 44–45](https://apps.atk-ks.org/sefaplikimi/uploads/documents/87a43adf-6ee2-42e5-a5af-043c031f514f.pdf#page=37).
  Ndërprerja e internetit dallohet nga prishja e pajisjes. Koha e zbuluar nga shfletuesi mund të jetë e përafërt.
  Kuponi i përkohshëm pa qasje në API nuk provon lëshimin e kuponit fiskal gjatë ndërprerjes.

**Vendimi i brendshëm** — Vazhdo me prova të izoluara. Ka ende mangësi përpara deklaratës së pajtueshmërisë. Ky kontroll mbulon arkën me operator, profilin personal të testimit dhe kodin e serverit. Nuk certifikon instalimin në Railway, pajisjen fizike ose konfigurimin e prodhimit.

## Çmimet dhe prova me dy artikuj

Sipas [kërkesave të ATK-së, nenet 25–26, f. 43–49](https://www.atk-ks.org/wp-content/uploads/2016/04/Kerkesat-Specifike-Teknike-dhe-Funksionale-per-Pajisjet-Elektronike-FiskaleSistemet-FiskaleSoftueret-Elektronike-Fiskale.pdf#page=43) dhe seksionit **Important Notes** në [Go](https://github.com/fiskalizimi/pos-golang#important-notes) dhe [C#](https://github.com/fiskalizimi/pos-csharp#important-notes), çmimi ka katër shifra pas presjes dhe totalet dy. Në Protobuf përkatësisht shumëzohen me 10 000 dhe 100.

| Artikulli | Çmimi € | Price | Sasia | Zbritja € | Total | Totali € | Portali i provës, çmimi |
|---|---:|---:|---:|---:|---:|---:|---:|
| Provë A | 0,5000 | 5000 | 2 | 0,10 | 90 | 0,90 | 50.0000 |
| Provë B | 1,0000 | 10000 | 1 | 0,00 | 100 | 1,00 | 100.0000 |
| Provë C, kartelë | 0,2000 | 2000 | 1 | 0,00 | 20 | 0,20 | pa dëshmi vizuale |

Për A dhe B, baza është 1,68 €, TVSH-ja 0,07 € + 0,15 € dhe pagesa 1,90 €. Fotografia e portalit dëshmon një shitje. Suksesi i hapave të tjerë është raportuar nga zhvilluesi. Nuk kemi lexuar kërkesën historike të nënshkruar. Përshkrimi i fushës Price në README përmend edhe centët. Shfaqja e çmimit 100 herë më të madh kërkon sqarim. Nuk ndryshojmë njësinë e protokollit në bazë të pamjes.

**Pyetje për ATK Test** — Për një çmim 0,5000 €, sasi 2, zbritje 0,10 € dhe total 0,90 €, a është e saktë të dërgohen Price=5000, Total=90 dhe TotalDiscount=10? A duhet portali ta shfaqë çmimin 0,5000? Bashkëngjit vetëm prova të anonimizuara.

## Matrica e verifikimit

Referencat i përkasin dokumentit bazë. Ndryshimi i publikuar në [Portalin SEF](https://apps.atk-ks.org/sefaplikimi/) u lexua gjatë fazës 8.4. Shih përditësimin në fillim të dokumentit.

| Fusha | Evidenca në projekt | Çfarë mbetet për të verifikuar ose zbatuar |
|---|---|---|
| Kuponi dhe QR, neni 25 pikat 1–4, 12–13 | atk-protocol.ts për A/C/D/E, nënshkrime, totalet dhe TVSH. sef-preflight.ts lexon veçmas dy mesazhet dhe kontrollon katër skenarët. | Skano QR nga printimi dhe krahaso me portalin. Provo sasi jo të plota, katër decimale dhe pagesë të ndarë. |
| Gjurmueshmëria, neni 25 pikat 5, 9–11 | fiscal.service.ts krijon kupon të ri me referencë për kthim dhe anulim. Testet mbulojnë kthim të pjesshëm dhe bllokimin e ndryshimeve. | Mungon arsyeja e detyrueshme e anulimit në kërkesë, ruajtje dhe printim. Demonstro ndërrimin përmes kthimit dhe një shitjeje të re. |
| Printimi, neni 25 pika 18 dhe neni 26 pikat 12–13 | Faqja fiscal/[couponId] ka pamje 80 mm, QR, norma, pagesa, zbritje dhe numër verifikimi. | Plotëso numrin ditor, identifikuesin e përbërë SEF, ID të operatorit, shenjën RKS dhe tekstin e-kupon. Dallo origjinalin nga KOPJE E KUPONIT dhe ruaj statusin OFFLINE të lëshimit. Kontrollo grupimin, adresën historike të njësisë dhe lexueshmërinë 58–100 mm. |
| Lidhja me ATK, neni 25 pikat 6, 15–16 dhe neni 26 pikat 4–5, 12 | fiscal.scheduler.ts ridërgon kuponët në pritje. Testohen edhe blloqet rezervë. Refuzimet përfundimtare dalin nga radha. | Përcakto me ATK trajtimin e refuzimit dhe përgjigjes së humbur pa krijuar dublikatë. Provo ndërprerje, rinisje dhe rend kronologjik për secilin POS. |
| Shkëputja e pajisjes nga API, neni 26 pika 4 | offline-pos.ts ruan shitjen në localStorage si JSON. Kuponi krijohet në server pas sinkronizimit. | **Mangësi**. Mbrojtje e enkriptuar lokale me kontroll qasjeje, rikuperim dhe migrim të radhës ekzistuese pa humbje. Verifiko sinjalizimin dhe regjistrimin e ndërprerjes. |
| Siguria dhe auditimi, nenet 25.5 dhe 26.2–9 | Kontrollet e roleve, ditari, raporti fiskal, HTTPS, çelës lokal i mbrojtur ose KMS. Rruga personale kontrollon çelësin dhe afatin e certifikatës. | Verifiko certifikatën edhe për biznesin, mbrojtjen për POS, enkriptimin, integritetin, afatin e ruajtjes dhe eksportin e historikut të çdo tentative. Numëruesi dhe gabimi i fundit nuk japin historikun. Provo rikthimin nga kopja rezervë dhe orën e serverit. |
| Përdorimi, neni 25 pika 14 dhe neni 26 pikat 1, 11 | Ndërfaqe shqip dhe integrim me librat, inventarin dhe TVSH. | Mungon mbulimi shumëgjuhësh i arkës. Verifiko njësitë dhe kategoritë ndaj shtojcës, iPhone dhe desktop. |
| Aktivizimi, nenet 25.7–8 dhe 26.14–15 | Profil personal i izoluar. ATK_ALLOW_PROD duhet të mbetet false gjatë provave. | Pas miratimit verifiko kodin e SEF dhe identifikuesin e zhvilluesit me ATK. Regjistro biznesin veçmas, me pajisje dhe kredenciale të veta. |

## Rendi i punës

1. Sqaro çmimin dhe verifiko ndryshimin e dokumentit. Mbyll mangësitë e ruajtjes lokale dhe gjurmëve të auditimit.
2. Plotëso anulimin, formatin e printimit, gjuhët dhe kontrollet e certifikatës. Testo me pajisje reale në mjedisin e provës.
3. Rakordo raportin ditor, kuponët dhe numrat e transaksionit me portalin. Dokumento provat pa sekrete dhe rishiko [procedurën e certifikimit të ATK-së](https://www.atk-ks.org/wp-content/uploads/2018/12/Kushtet-dhe-Procedurat-per-Aplikimin-Certifikimin-dhe-Mirembajtjen-e-Softuereve-Elektronike-Fiskale-SEF.pdf).

Testet automatike përdorin shërbim të simuluar dhe PostgreSQL të përkohshëm. Rezultatet gjenden në kontrollet e [PR 32](https://github.com/Klev1si/Kontabilitet/pull/32).

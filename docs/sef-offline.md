# Prova praktike pa internet në Klemora

## Auditimi

- Arka e biznesit përdor `apps/web/lib/offline-pos.ts` dhe `offline-vault.ts`. Shitja me ID të qëndrueshme ruhet në IndexedDB me AES-GCM. Web Locks koordinon skedat. Përgjigjja e paplotë nuk e heq shitjen nga radha. Çelësi lokal ndodhet në të njëjtin profil të shfletuesit, prandaj pajisja duhet mbrojtur. Fshirja e të dhënave të shfletuesit mund të humbë shitjet e pasinkronizuara.
- `fiscal-offline.service.ts` dhe `FiscalService.byClientId` kontrollojnë ID-në në transaksion me bllokim. Regjistrimi në Klemora dhe pranimi nga ATK janë hapa të veçantë. Përdorimi i arkës së biznesit mund të ndryshojë librat dhe stokun.
- Simulimi ekzistues në `sef-center.ts` përdor memorie të përkohshme. Para këtij ndryshimi profili personal nuk kishte rrugë për rihapje pa rrjet dhe ruajtje të shitjes pas mbylljes së skedës.
- Faqja e re `/sef/offline` ripërdor ruajtjen e arkës me radhë të veçantë për deri në 10 shitje fikse në shfletues. Service worker përgatit faqen statike dhe skedarët e saj. Përgjigjet e API-së së profilit personal nuk futen në cache. Në pajisje të përbashkëta përdor profil të veçantë shfletuesi.

## Procedura

1. Hyr te `/sef` me POS të regjistruar, hap **Prova praktike pa internet** dhe kliko **Përgatit provën**. Prit mesazhin e gatishmërisë. Nëse kërkohet, rifresko faqen me rrjet. Përdor Chrome ose Edge në HTTPS, në dritare të zakonshme.
2. Lër **Vetëm Klemora** për provën e parë. Funksionon edhe pas Z. Serveri ruan një konfirmim teknik me ID dhe orë. Nuk lëshon kupon, nuk ndryshon serinë ose Z dhe nuk kontakton ATK.
3. Shkëput rrjetin. Nëse Wi-Fi ende shfaqet aktiv, përdor **Kontrollo lidhjen me Klemora**. Ruaj 1,90 €. Shëno ID-në dhe prit “1 në pritje”. Me **Shto shitjen** ruaj edhe katër shitje. Kontrollo pesë ID të ndryshme dhe 9,50 € para rilidhjes. Pas rihapjes mund të sinkronizosh radhën ekzistuese.
4. Mbyll skedën dhe rihap adresën e plotë `/sef/offline` në të njëjtin shfletues pa internet. ID-ja duhet të mbetet e njëjtë. Mos përdor rifreskim të detyruar që anashkalon service worker.
5. Rilidhu me faqen hapur. Prit “0 në pritje” dhe konfirmimin me të njëjtën ID. Rifresko dhe kontrollo një regjistrim në historik. Shfaqen 10 të fundit. Te provat manuale të SEF mund të regjistrosh vëzhgimin dhe destinacionin.
6. Vetëm për provën e dytë me POS të hapur dhe hapin e radhës “Shitje me para në dorë”, zgjidh **ATK Test** para shkëputjes. Konfirmimi gjatë ruajtjes autorizon dërgimin automatik pas rilidhjes. Nënshkrimi dhe dërgimi bëhen në server me kohën lokale të shitjes të ruajtur si UTC. Çdo shitje kërkon konfirmim dhe hap një seri më vete. Vetëm seria e fundit vazhdon me kthim në panel. Kontrollo në portal që secila ID kuponi dhe transaksioni në raport shfaqet një herë. Kontrollo edhe orën origjinale të lëshimit. Përdor X · Dita për të parë të gjitha shitjet. Ky laborator nuk prodhon kupon fiskal të nënshkruar pa rrjet dhe nuk zëvendëson provën e arkës reale.

## Ndërprerja gjatë sinkronizimit

1. Te **Përgatit provën**, zgjidh destinacionin dhe vonesën 10, 20 ose 30 sekonda. Si parazgjedhje nuk ka vonesë. Koha llogaritet nga konfirmimi i përpunuar deri te shitja pasuese. Rifreskimi nuk e shkurton afatin.
2. Aktivizo **Simulo humbjen e përgjigjes së parë**. Me internet të shkëputur ruaj tri shitje dhe rihap faqen në një skedë tjetër. Kontrollo ID-të para rilidhjes.
3. Rikthe rrjetin. Pas pranimit të parë shfletuesi lë shitjen në radhë dhe ndalet në të dyja skedat. Në ATK Test ky është një dërgim i vërtetë në mjedisin testues. Simulimi prek vetëm konfirmimin nga Klemora te shfletuesi.
4. Kliko **Vazhdo sinkronizimin** në njërën skedë. Serveri duhet të kthejë konfirmimin e ruajtur për të njëjtën ID. Kur shfaqet numërimi, kliko **Pauzo sinkronizimin**. Pauza ruhet në radhën e enkriptuar dhe nuk anulon kërkesën në proces. Rihap skedën pa internet, rilidhu dhe kontrollo që pauza vazhdon. Vazhdo nga skeda tjetër.
5. Në një provë pa gabime të tjera priten 4 tentativa, 3 konfirmime dhe 1 dublikim i parandaluar. Numërohen edhe tentativat pa përgjigje kur shfletuesi raporton lidhje aktive. Vetëm konfirmimet e ripërdorura nga serveri numërohen si dublikime të parandaluara. Numëruesit e grupit të fundit ruhen lokalisht në këtë shfletues. Historiku i serverit ruan konfirmimet origjinale. Verifiko kuponët veçmas në portal.

## Kufijtë dhe rikuperimi

### Prova të skaduara në profilin personal

1. Me internet aktiv, hap `/sef/offline` në të njëjtin profil shfletuesi. Pas 24 orësh nga shitja e parë në pritje, klienti ndal sinkronizimin. Ora e serverit vendos nëse lejohen veprimet e arkivimit.
2. Zgjidh **Kontrollo ID-të me Klemora**. Serveri kontrollon grupin dhe konfirmimet e ruajtura të POS-it, përfshirë shitjet që kanë dalë nga radha. Ky hap nuk kontakton ATK. Shkarko raportin TXT dhe krahaso numrat e kuponëve dhe transaksioneve me historikun dhe portalin ATK Test. Nëse ka një kupon të pashpjeguar, ndalo.
3. Vetëm pas krahasimit shëno kutinë dhe konfirmo **Arkivo grupin pa ridërgim**. Për shembull, nga 10 shitje me 1 të konfirmuar dhe 9 pa konfirmim, kuponi i parë mbetet në X dhe 9 provat (17,10 €) mbeten të dokumentuara në arkiv. Asnjë kupon nuk anulohet, krijohet ose ridërgohet nga arkivimi. Arkivi ruhet në profilin e enkriptuar, bashkë me ID-të, kohët dhe konfirmimet. Fshirja e profilit fshin edhe arkivin.
4. Nëse mungon përgjigjja, përsërit kontrollin me të njëjtën radhë. **Përfundo arkivimin** përdor arkivin ekzistues. Shfletuesi heq kopjet vetëm pas përgjigjes së konfirmuar për të njëjtin grup. Në rast gabimi mos fshi të dhënat e shfletuesit.
5. Verifiko **0 në pritje**, arkivin dhe raportin X. Përgatit një provë të re me ID të reja. Pas një grupi të ndërprerë, shitja e re offline hap seri më vete dhe ruan kuponin e mëparshëm në historik. Nga paneli mund të kthesh vetëm shitjen e fundit.

### Sinkronizimi i zakonshëm

- Sinkronizimi kërkon një skedë të laboratorit të hapur dhe sesion të vlefshëm. Gabimet e rrjetit riprovohen çdo 15 sekonda. Dështimet e profilit ose konfirmimit kërkojnë kontroll. Dritarja 24-orëshe është kufi teknik i provës.
- Mos ndrysho profilin, serinë apo ditën Z ndërsa prova pret. Ndryshimi i versionit të profilit bllokon një dërgim të ri nga radha e vjetër. Mos e fshi kopjen lokale përpara kontrollit të historikut dhe portalit. Fshirja lokale nuk anulon një transaksion.
- Nëse mungon përgjigjja Klemora → shfletues, e njëjta ID merr konfirmimin e ruajtur. Nëse mungon përgjigjja ATK → Klemora, mbetet bllokimi ekzistues i rezultatit të paqartë. Nuk ridërgohet automatikisht te ATK.
- Testet `test/sef-retest.e2e.ts` dhe `test/fiscal-offline.e2e.ts` kërkojnë PostgreSQL të izoluar. `deploy/check-sef-offline.cjs` provon ndaljen e rrjetit në Chrome, rihapjen, humbjen e përgjigjes, dy skeda dhe konfirmimin me API të simuluar. `deploy/check-offline-pos.cjs` kontrollon radhën e biznesit. Këto nuk janë prova në serverin e ATK-së.

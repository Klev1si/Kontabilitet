# Prova praktike pa internet në Klemora

## Auditimi

- Arka e biznesit përdor `apps/web/lib/offline-pos.ts` dhe `offline-vault.ts`. Shitja me ID të qëndrueshme ruhet në IndexedDB me AES-GCM. Web Locks koordinon skedat. Përgjigjja e paplotë nuk e heq shitjen nga radha. Çelësi lokal ndodhet në të njëjtin profil të shfletuesit, prandaj pajisja duhet mbrojtur. Fshirja e të dhënave të shfletuesit mund të humbë shitjet e pasinkronizuara.
- `fiscal-offline.service.ts` dhe `FiscalService.byClientId` kontrollojnë ID-në në transaksion me bllokim. Regjistrimi në Klemora dhe pranimi nga ATK janë hapa të veçantë. Përdorimi i arkës së biznesit mund të ndryshojë librat dhe stokun.
- Simulimi ekzistues në `sef-center.ts` përdor memorie të përkohshme. Para këtij ndryshimi profili personal nuk kishte rrugë për rihapje pa rrjet dhe ruajtje të shitjes pas mbylljes së skedës.
- Faqja e re `/sef/offline` ripërdor ruajtjen e arkës me radhë të veçantë për një shitje fikse në shfletues. Service worker përgatit faqen statike dhe skedarët e saj. Përgjigjet e API-së së profilit personal nuk futen në cache. Në pajisje të përbashkëta përdor profil të veçantë shfletuesi.

## Procedura

1. Hyr te `/sef` me POS të regjistruar, hap **Prova praktike pa internet** dhe kliko **Përgatit provën**. Prit mesazhin e gatishmërisë. Nëse kërkohet, rifresko faqen me rrjet. Përdor Chrome ose Edge në HTTPS, në dritare të zakonshme.
2. Lër **Vetëm Klemora** për provën e parë. Funksionon edhe pas Z. Serveri ruan një konfirmim teknik me ID dhe orë. Nuk lëshon kupon, nuk ndryshon serinë ose Z dhe nuk kontakton ATK.
3. Shkëput rrjetin. Nëse Wi-Fi ende shfaqet aktiv, përdor **Kontrollo lidhjen me Klemora**. Ruaj 1,90 €. Shëno ID-në dhe prit “1 në pritje”.
4. Mbyll skedën dhe rihap adresën e plotë `/sef/offline` në të njëjtin shfletues pa internet. ID-ja duhet të mbetet e njëjtë. Mos përdor rifreskim të detyruar që anashkalon service worker.
5. Rilidhu me faqen hapur. Prit “0 në pritje” dhe konfirmimin me të njëjtën ID. Rifresko dhe kontrollo një regjistrim në historik. Shfaqen 10 të fundit. Te provat manuale të SEF mund të regjistrosh vëzhgimin dhe destinacionin.
6. Vetëm për provën e dytë me POS të hapur dhe hapin e radhës “Shitje me para në dorë”, zgjidh **ATK Test** para shkëputjes. Konfirmimi gjatë ruajtjes autorizon dërgimin automatik pas rilidhjes. Nënshkrimi dhe dërgimi bëhen në server me kohën lokale të shitjes të ruajtur si UTC. Kontrollo kuponin dhe transaksionin në portal. Në SEF seria vazhdon me kthimin. Ky laborator nuk prodhon kupon fiskal të nënshkruar pa rrjet dhe nuk zëvendëson provën e arkës reale.

## Kufijtë dhe rikuperimi

- Sinkronizimi kërkon një skedë të laboratorit të hapur dhe sesion të vlefshëm. Gabimet e rrjetit riprovohen çdo 15 sekonda. Dështimet e profilit ose konfirmimit kërkojnë kontroll. Dritarja 24-orëshe është kufi teknik i provës.
- Mos ndrysho profilin, serinë apo ditën Z ndërsa prova pret. Ndryshimi i versionit të profilit bllokon një dërgim të ri nga radha e vjetër. Mos e fshi kopjen lokale përpara kontrollit të historikut dhe portalit. Fshirja lokale nuk anulon një transaksion.
- Nëse mungon përgjigjja Klemora → shfletues, e njëjta ID merr konfirmimin e ruajtur. Nëse mungon përgjigjja ATK → Klemora, mbetet bllokimi ekzistues i rezultatit të paqartë. Nuk ridërgohet automatikisht te ATK.
- Testet `test/sef-retest.e2e.ts` dhe `test/fiscal-offline.e2e.ts` kërkojnë PostgreSQL të izoluar. `deploy/check-sef-offline.cjs` provon ndaljen e rrjetit në Chrome, rihapjen, humbjen e përgjigjes, dy skeda dhe konfirmimin me API të simuluar. `deploy/check-offline-pos.cjs` kontrollon radhën e biznesit. Këto nuk janë prova në serverin e ATK-së.

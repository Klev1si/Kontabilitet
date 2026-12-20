# Faza 8 — Auditimi teknik i SEF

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

Referencat i përkasin dokumentit bazë. [Portali SEF](https://apps.atk-ks.org/sefaplikimi/) publikon edhe [ndryshimin e kërkesave](https://apps.atk-ks.org/sefaplikimi/uploads/documents/4994a4cd-75c8-46fd-bb7c-d541e4aa0e40.pdf). Teksti i këtij skanimi nuk u lexua dot gjatë kontrollit. Krahasimi me ndryshimin mbetet i hapur para nënshkrimit të deklaratës.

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

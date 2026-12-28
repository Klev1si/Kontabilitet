# Qendra e testimit ATK

## Kuponi QR / PDF

1. Zgjidh një seri me kupon të ri të konfirmuar, hap **Kuponi QR / PDF**, zgjidh numrin dhe shtyp **Hap kuponin**. Për shitjet offline prit sinkronizimin. Kuponët e vjetër pa nënshkrimin e ruajtur nuk mund të riprintohen nga ky panel.
2. Kontrollo numrin, transaksionin, kohën e lëshimit, referencën, pagesën, zbritjen dhe grupet e TVSH-së kundrejt portalit. Kthimet dhe anulimet paraqiten me efekt negativ. Numri ditor numëron kuponët e provës së POS-it për ditën e lëshimit.
3. Shkarko PDF-në në 80 dhe 58 mm. Për letër përdor madhësinë reale. Kopja është simulim pa vlerë fiskale. Riprintimi verifikon nënshkrimet e ruajtura dhe nuk krijon transaksion.
4. Për kontroll optik hap kuponin e njëjtë në telefon dhe fotografo QR-në nga ekrani tjetër ose nga letra. Zgjidh fotografinë te kuponi në telefon. Krahasimi kryhet në shfletues. Ruaj rezultatin me **Shkarko kontrollin (.txt)**. Te **Prova manuale** shëno nëse u përdor ekran apo letër. Kontrolli në ekran nuk provon cilësinë e printimit.

QR përmban mesazhin CitizenCoupon dhe nënshkrimin sipas [shembullit teknik](https://github.com/fiskalizimi/pos-golang#qr-code). Numri personal maskohet në tekst por mund të lexohet nga QR. Mos publiko PDF, fotografi apo QR. Krahasimi lokal nuk konfirmon certifikimin nga ATK.

## Përdorimi i qendrës

Hape `/sef` me profilin personal të aktivizuar. Zgjidh serinë sipas datës, versionit, degës dhe POS-it. Për një POS të ri kryej fillimisht regjistrimin dhe katër hapat bazë. Seria ekzistuese vazhdon pa riregjistrim. Të dhënat e qendrës ruhen në profilin e enkriptuar. Fshirja e profilit fshin edhe evidencën lokale.

1. **Skenarët → Simulo ndërprerjen**. Simulimi përdor çelësa të përkohshëm dhe një radhë në memorie për dy kuponë. Prit dy në radhë, dy të përpunuar, një përsëritje të ndaluar dhe zero të mbetur. Nuk kontakton ATK dhe nuk provon ndërprerjen fizike të internetit.
2. **Krahaso me ATK**. Për secilin ID kuponi, kopjo nga portali numrin e transaksionit si tekst, llojin, totalin, TVSH-në dhe zbritjen. Përdor shuma pozitive me presje ose pikë. Historiku ruan çdo kontroll, ndërsa treguesi i përputhjeve përdor rezultatin e fundit për kupon. Kuponët jashtë serisë nuk përfshihen.
3. **Skenarët → Dërgo**. Vetëm pas konfirmimit dërgohet një kupon te mjedisi i shfaqur. Prova e zgjeruar nis nga seria e fundit me katër kuponë. Shitja 2,90 € kombinon rrumbullakimin e 3 × 0,3333 €, TVSH 0%, 8%, 18% dhe zbritjen 0,10 €. Kthimi i pjesshëm 1,00 € referon shitjen dhe kthen vetëm artikullin me 18%. Bilanci i serisë bëhet 1,90 €. Kontrollo secilin rezultat në portal. Për rezultat të paqartë kontrollo portalin pa ridërguar.
4. **Prova manuale**. Regjistro vëzhgimet për letrën dhe QR, raportet X/Z, ndërprerjen reale dhe rakordimin ditor. Kryej këto prova veçmas në pajisjet përkatëse. Shmang identifikuesit personalë në shënime.
5. **Raporti**. Shkarko tekstin për serinë e zgjedhur dhe ruaje privatisht. Përmban numrat e kuponëve, transaksionet dhe shënimet. Raporti është evidencë e brendshme. Nuk lëshon certifikatë dhe nuk dorëzon aplikim.

Për zhvillim përdor `test/sef-retest.e2e.ts` me PostgreSQL të izoluar dhe `deploy/check-sef-center.cjs` me `SEF_URL` të drejtuar te ndërtimi lokal i aplikacionit. Testet përdorin shërbime të simuluara.

## Auditimi i çmimeve të artikujve · 27 dhjetor 2026

Në [udhëzuesin Go](https://github.com/fiskalizimi/pos-golang#important-notes) dhe [udhëzuesin C#](https://github.com/fiskalizimi/pos-csharp#important-notes), seksioni “Important Notes” cakton 0,0001 € për çmimin dhe 0,01 € për totalet. Skemat [Go](https://github.com/fiskalizimi/pos-golang/blob/main/models.proto) dhe [C#](https://github.com/fiskalizimi/pos-csharp/blob/main/models.proto) përdorin int64 për fushat Price (2) dhe Total (5). Tipi nuk përcakton shkallën.

Të dy shembujt e ndërtimit të kuponit përdorin Price=15000, Quantity=3 dhe Total=45000. Për 3 × 1,50 €, rregulli i mësipërm jep Total=450. Përshkrimi i Price përmend edhe centët. Për këtë arsye mbetet e hapur pyetja nëse portali shfaq centë, përdor një shkallë tjetër ose kërkon ndryshim në dërgim. [Kërkesa për sqarim](kerkese-atk-cmimet.txt) është gati për shqyrtim.

### Gjurmimi në Klemora

- `fiscal.service.ts` konverton çmimin në katër shifra dhjetore për shitjen dhe kthimin. `lineAmounts` rrumbullakon vlerën bruto në centë. `atk-protocol.ts` kalon `unitPrice4` në Price dhe `totalCents` në Total. Ndërtuesi në `atk/coupon.ts` e kthen çmimin neto në bruto përpara kodimit me katër shifra.
- `sef-preflight.ts` dhe `sef-center.ts` përcaktojnë kuponët e provës. Testi `sef-retest.e2e.ts` lexon mesazhin e nënshkruar në një server lokal me Protobuf dhe kontrollon vlerat më poshtë. Ky test riprodhon skenarin. Nuk ka kopje të mesazhit historik të nënshkruar për gjashtë kuponët e parë.
- Nuk u ndryshua shkalla e kodimit. Portalit i përputhen sasitë dhe totalet për tre rreshtat e shitjes dhe rreshtin B të kthimit. Çmimet e paraqitura janë numerikisht 100 herë vlerat në euro.

| Artikulli | Price | Çmimi € | Sasia | Total | Çmimi në portal | Totali në portal |
|---|---:|---:|---:|---:|---:|---:|
| Provë 0% | 3333 | 0,3333 | 3 | 100 | 33.3300 | 1.0000 |
| Provë A | 5000 | 0,5000 | 2 | 90 | 50.0000 | 0.9000 |
| Provë B | 10000 | 1,0000 | 1 | 100 | 100.0000 | 1.0000 |

### Përdorimi

Hap `/sef → Qendra e testimit ATK → Çmimet`. Zgjidh kuponin dhe shkruaj vlerat si në portal, pa i pjesëtuar me 100. Për A totali pas zbritjes është 0,90 €. Ruaj krahasimin. Çdo provë mbetet në raport, përmbledhja numëron rezultatin e fundit për kupon. Çmimet kontrollohen veçmas nga transaksioni dhe totalet e kuponit.

Për kuponët e rinj të qendrës ruhen në profilin e enkriptuar vetëm fushat e nevojshme të artikujve nga mesazhi POS i nënshkruar. Për të vjetrit vlerat rindërtohen nga skenari aktual dhe shënohen si të tilla. Krahasimi nuk dërgon asgjë te ATK.

## Raportet X / Z të profilit personal

Hap `/sef → Qendra e testimit ATK → Raportet X / Z`. Raportet janë të brendshme, për një POS prove dhe degën përkatëse. Leximi, printimi dhe mbyllja nuk bëjnë kërkesa te ATK dhe nuk ndryshojnë arkën e biznesit.

- **X · Seria** përmbledh kuponët me transaksion të serisë së zgjedhur, edhe nëse prova ka kaluar mesnatën. Ndryshimi i serisë në krye ndryshon këtë pamje.
- **X · Dita** përfshin të gjitha seritë e atij POS-i për datën e zgjedhur, sipas orës së Kosovës. Për kuponët e rinj përdoret ora e lëshimit. Për kuponët e ruajtur para kësaj shtese përdoret ora e konfirmimit, e cila mund të jetë në ditën pasuese pranë mesnatës.
- **Mbyll ditën me Z** ruan një herë shifrat, transaksionet dhe gjendjen e krahasimeve për atë ditë. Kontrollo të gjitha seritë para konfirmimit. Një dërgim në pritje ose me rezultat të paqartë pengon mbylljen. Krahasimet e papërfunduara dhe dallimet shfaqen në konfirmim dhe ruhen me raportin. Mbyllja e sotme bllokon kuponë të tjerë për atë POS deri ditën tjetër. Rifresko faqen pas mesnatës.
- **Historiku Z** lejon përzgjedhjen e ditëve të mbyllura. Krahasimet e reja përditësojnë X dhe nuk rishkruajnë Z. Historiku ruhet brenda profilit të enkriptuar dhe fshihet me profilin. Shkarko kopjen përpara fshirjes.
- **Shkarko** krijon skedar teksti dhe **Printo / PDF** hap vetëm përmbajtjen e raportit në një dritare për printim. Raportet përmbajnë numrat e kuponëve dhe transaksioneve. Ruaji privatisht.

Shumat dhe grupet e TVSH-së bazohen te gjashtë skenarët e fiksuar të provës, të kontrolluar para dërgimit. Vetëm kuponët e konfirmuar hyjnë në raport. Kthimet dhe anulimet paraqiten si shuma pozitive në kolonat përkatëse dhe zbriten në llogaritjen neto. Për një seri të plotë prit 5,00 € shitje, 2,90 € kthime, 0,20 € anulime, 1,90 € neto, 1,83 € pa TVSH, 0,07 € TVSH dhe 0,10 € zbritje neto. Dy seri të plota në të njëjtën ditë japin 3,80 € neto nëse nuk ka kuponë të tjerë.

Përputhja me portalin bazohet te verifikimet manuale të ruajtura për çdo kupon. Dallimet në artikuj numërohen veçmas. Raporti nuk mbulon kuponë që mungojnë në profil, POS të tjera ose të gjithë portalin.

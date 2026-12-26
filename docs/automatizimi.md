# Automatizimi i kontabilitetit

Hap **Automatizimi** në menynë e biznesit. Muaji filtron dokumentet për shqyrtim, propozimet bankare, raportin e qendrave dhe kontrollet. Planet dhe pozicionet valutore shfaqin edhe periudha të tjera.

## Planet dhe shabllonet

- Te **Shabllonet** përgatit dy ose më shumë rreshta me debi dhe kredi të barabarta. Përdore menjëherë për një draft me datë të zgjedhur ose zgjidhe te **Planet → Periodik** për të përsëritur të njëjtat shuma çdo muaj.
- Për një sigurim prej 1 200 € për 12 muaj regjistro fillimisht parapagimin në aktiv, për shembull në 1500, kundrejt bankës ose furnitorit. Nëse e ke regjistruar tashmë, mos e përsërit. Te **Planet → Shpenzim i parapaguar** zgjidh shpenzimin në debi, parapagimin në kredi, shumën 1 200, 12 muaj dhe datën e njohjes së parë. Krijohen 12 këste nga 100 €. Nëse fatura është regjistruar e tëra si shpenzim, kontrollo dhe riklasifiko fillimisht parapagimin.
- Për të ardhura të shtyra regjistro detyrimin fillestar veçmas. Plani e debiton detyrimin dhe krediton të hyrat. Zgjidh llogarinë e dedikuar të biznesit ose krijoje te Plani kontabël.
- Planet zgjasin 1–120 muaj. Centët e mbetur ndahen duke filluar nga kësti i parë. Për një plan që nis më 31 janar, kësti i shkurtit bie në ditën e fundit dhe i marsit më 31.
- Shërbimi kontrollon këstet në nisje dhe çdo 15 minuta sipas orës së Kosovës. Krijon drafte për datat e arritura me lejet aktuale të krijuesit. Mund ta kryesh edhe me **Gjenero tani**. Posto draftet te **Regjistrimet**. Fshirja e një drafti në plan aktiv e kthen këstin për rigjenerim. Për ta ndërprerë planin përdor **Ndalo** para fshirjes. Regjistrimet e krijuara ruhen. Variabli LEDGER_SCHEDULER=false çaktivizon gjenerimin automatik.

## Banka dhe valutat

Te **Banka** vendos tekstin që duhet të gjendet në përshkrim, palë ose referencë, drejtimin dhe llogarinë. Kur përputhen disa rregulla, shqyrto propozimet dhe konfirmo vetëm njërin. Konfirmimi poston shumën e plotë me mekanizmin e përputhjes së bankës. Për pagesa faturash ose ndarje në disa llogari përdor modulin Banka.

Te **Valutat** regjistro një pozicion të arkëtueshëm ose të pagueshëm me shumën origjinale dhe kursin manual në EUR për njësi. Posto draftin e krijuar. Kur shlyhet plotësisht, jep kursin e shlyerjes, bankën ose arkën dhe llogaritë e fitimit e humbjes. Për shembull, arkëtimi i 100 USD me kurs 0,95, regjistruar fillimisht me 0,90, krijon fitim 5 €. Kontrollo e posto draftin e shlyerjes. Për korrigjim storno shlyerjen para pozicionit fillestar. Mos e posto të njëjtën lëvizje përsëri nga ekstrakti.

Libri kryesor mbetet në euro. Ky funksion mbulon pozicionet e krijuara këtu. Nuk konverton faturat ekzistuese, nuk merr kurse automatikisht dhe nuk bën shlyerje të pjesshme ose rivlerësim në fund të muajit.

## Kontrolli

- Te **Miratimi**, përdoruesi me leje për mbylljen e periudhave mund të aktivizojë miratimin për të gjithë biznesin. Sigurohu që ka edhe një përdorues tjetër me leje postimi ose lëshimi. Regjistrimet manuale, draftet automatike të këtij moduli dhe faturat draft kërkojnë shqyrtim të pavarur. Çdo ndryshim i përmbajtjes kërkon miratim të ri. Miratimi dhe postimi janë dy veprime. Modulet me postim të drejtpërdrejtë si banka dhe pagat ruajnë rrjedhën e tyre.
- **Kontrolli mujor** shfaq këstet e pagjeneruara, draftet e regjistrimeve dhe faturave, transaksionet pa përputhje, llogaritë joaktive të përdorura dhe gabimet e balancës. Këstet e pagjeneruara dhe regjistrimet draft bllokojnë mbylljen. Anulo planet e panevojshme ose gjenero këstet dhe posto regjistrimet.
- Te **Qendrat e kostos** krijo një qendër me kod unik dhe departament. Ajo përdor edhe kartelën e projektit. Caktoje në shabllon, plan ose pozicion valutor. Raporti mujor përmbledh të hyrat dhe shpenzimet e postuara për secilën qendër dhe rezultatin e departamentit.

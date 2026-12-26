# Menaxhimi financiar

Hap **Menaxhimi financiar** te raportet e biznesit. Zgjidh vitin dhe, nëse duhet, muajin. Parashikimi nis nga dita e sotme. Abonimet vlejnë për përdoruesin dhe biznesin aktual.

## Buxheti

Përdoruesit me lejen e raporteve mund të shohin krahasimin. Për ndryshime duhet leja e postimit të regjistrimeve.

1. Te **Buxheti** zgjidh llogarinë e të hyrave ose të shpenzimeve.
2. Jep shumën për të gjithë vitin ose çaktivizo ndarjen e barabartë dhe plotëso të 12 muajt. Për 1 200,01 € ndarja jep 100,01 € në janar dhe 100 € në secilin muaj tjetër.
3. Për shpenzimet, cakto nëse kostoja ndryshon me shitjet. Ruaj buxhetin. Ndryshimi prek vitin e zgjedhur edhe kur po shikon vetëm një muaj. Nëse një koleg ka ndryshuar ndërkohë të njëjtën llogari, rifresko faqen dhe rishiko vlerat.
4. Krahaso planin me realizimin. Realizimi përfshin regjistrimet e postuara, duke përjashtuar mbylljen e vitit dhe stornon e saj. Diferenca është realizimi minus plani. Te shpenzimet tejkalimi i planit shfaqet me të kuqe.

**Rentabiliteti** krahason pragun e planifikuar dhe të realizuar. Norma e kontributit është pjesa e të hyrave që mbetet pasi zbriten kostot e ndryshueshme. Pragu llogaritet duke pjesëtuar kostot fikse me këtë normë dhe rrumbullakohet lart në cent. Për 200 € të hyra, 32 € kosto të ndryshueshme dhe 100 € kosto fikse, pragu është 119,05 €. Kur të hyrat ose kontributi nuk janë pozitivë, pragu mbetet i papërcaktuar. Si pikënisje vetëm 5100 është kosto e ndryshueshme dhe 5800 përjashtohet nga pragu.

## Paraja dhe marzhet

- **Paraja** tregon gjendjen në arkën dhe bankat e lidhura me sistemin, plus hyrjet dhe minus daljet e pritshme për 30, 60 dhe 90 ditë, duke numëruar edhe sot. Horizontet janë kumulative. Mos i mblidh. Vlerësimi përdor afatet e faturave të hapura, mesataren e tri listëpagesave të fundit, saldon e TVSH-së dhe afatet me shumë në kalendar. Arkëtimet e vonuara mbi 60 ditë shfaqen veçmas. Kontrollo për shpenzime që i ke shënuar edhe në kalendar edhe në faturë.
- **Produktet** përfshijnë artikujt e identifikuar në fatura, nota krediti dhe kuponë POS. **Klientët** përdor faturat e shitjes dhe notat e kreditit sipas partnerit. **Degët** përdor numrin fiskal të degës në kupon, ose atë të pajisjes kur mungon në kupon, në mjedisin fiskal aktiv. Anulimet zbriten. Faturat pa degë nuk shpërndahen te POS.
- Marzhi bruto është vlera e shitjeve pa TVSH minus kostoja e regjistruar e inventarit. Shërbimet pa lëvizje inventari kanë kosto direkte zero në këtë raport. Nuk shpërndahen pagat, qiraja dhe shpenzimet e përbashkëta. Raportet janë këndvështrime të ndryshme dhe mund të mbulojnë të njëjtën shitje.

## Konsolidimi

Zgjidh bizneset që dëshiron të krahasosh. Shumat e përbashkëta përfshijnë vetëm bizneset e përzgjedhura ku ke leje të lexosh raportet. Të hyrat, shpenzimet dhe rezultati mbulojnë periudhën. Paraja dhe detyrimet janë gjendje në fund të saj. Përmbledhja në euro nuk eliminon transaksionet ndërmjet bizneseve.

## Raportet me email

Te **Email** aktivizo sipas dëshirës raportin ditor, javor ose mujor. Çdo abonim është individual dhe fillimisht i çaktivizuar. Dërgohet vetëm në adresën e llogarisë, pas rikontrollimit të lejeve. Përmbledhja përmban të hyrat, shpenzimet, rezultatin, paranë, të arkëtueshmet dhe të pagueshmet.

Shërbimi kontrollon çdo 15 minuta sipas datës në Kosovë. Raportet mbulojnë ditën e kaluar, javën e plotë të kaluar nga e hëna në të diel, ose muajin e kaluar. Aktivizimi planifikon dërgimin në fillimin e periudhës tjetër. Pas një ndërprerjeje merret periudha e fundit e plotë. Për të shmangur dërgimin e dyfishtë periudha rezervohet para dërgimit dhe dështimi nuk riprovohet automatikisht. Kontrollo statusin te Email.

Për dërgim real kërkohet konfigurimi SMTP i aplikacionit. Pa SMTP_URL raporti vetëm regjistrohet. SMTP_URL=json shërben për simulim. FINANCE_SCHEDULER=false ndal kontrollin automatik.

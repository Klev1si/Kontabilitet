# Inventari i avancuar

Te **Inventari → Inventari i avancuar** zgjidh artikullin e stokut. Përdoruesi me leje leximi mund të shohë të dhënat e inventarit. Regjistrimet kërkojnë leje për menaxhimin e tij. Lidhja me pajisjen POS kërkon lejen e cilësimeve fiskale.

## Njësitë dhe paketimet

1. Përcakto njësinë bazë te Artikujt, për shembull copë ose kilogram.
2. Shto një paketim me emrin, faktorin e konvertimit dhe barkodin e vet. Për shembull, një pako me gjashtë shishe ka faktor 6. Një qese 250 g për një artikull që matet në kg ka faktor 0,25.
3. Në POS skano barkodin e paketimit ose zgjidh **Shit paketim**. Dy pako me nga gjashtë copë shtojnë 12 copë. Çmimi i paketimit rrjedh nga çmimi i njësisë bazë.
4. Në faturën e blerjes ose shitjes zgjidh artikullin dhe kliko paketimin për të vendosur numrin e pakove. Formulari shfaq sasinë në njësinë bazë. Shkruaj çmimin për njësi bazë.

## LOT-et, skadencat, seritë dhe variantet

Nga artikulli bazë krijo kod të ri për secilin LOT, numër serik ose kombinim të modelit, madhësisë dhe ngjyrës. Artikulli i ri merr çmimin, njësinë dhe llogaritë e bazës dhe fillon me stok zero. Zgjidh kodin e ri në blerje dhe shitje. Stoku ekzistues i artikullit bazë nuk shpërndahet automatikisht.

- Artikulli me numër serik ka vetëm zero ose një njësi në të gjitha magazinat së bashku.
- **Skadencat** rendit artikujt me stok dhe shënon produktet e skaduara ose me afat brenda 30 ditëve. Pas datës së skadimit sistemi bllokon daljen në shitje dhe prodhim.
- Zgjidh LOT-in fizik që po del. FIFO llogarit koston brenda kodit të zgjedhur.

## Metoda e kostos

Mesatarja e ponderuar vazhdon të përdoret derisa të aktivizosh FIFO për artikullin. Aktivizimi është i përhershëm. Stoku ekzistues bëhet një shtresë me vlerën e tij aktuale. Çdo hyrje e re krijon një shtresë. Dalja konsumon shtresat sipas radhës së postimit. Kostoja llogaritet për artikullin në nivel biznesi. Transferimi midis magazinave ruan shtresat. Sistemi bllokon anulimet që do të krijonin mospërputhje me gjendjen FIFO.

## Transporti dhe dogana

Te fatura e blerjes, shto një rresht pa artikull për transportin ose doganën. Aktivizo **Transport / doganë** dhe zgjidh llogarinë e stokut të mallrave përkatëse. Shuma shpërndahet sipas peshës në vlerë të artikujve të asaj llogarie në të njëjtën faturë. Për dy llogari përdor rreshta të veçantë. Shpenzimet në dokumente të tjera nuk lidhen automatikisht.

## Magazina dhe POS-i

Te **Magazinat e POS-it** zgjidh magazinën për pajisjen dhe ruaj. Pa caktim përdoret magazina kryesore. Kthimi ose anulimi i kuponit përdor magazinën e shitjes fillestare.

## Numërimi fizik dhe dëmtimet

- Në telefon hap faqen me HTTPS dhe lejo kamerën. Zgjidh magazinën. Skano me kamerë, me lexues ose shkruaj kodin. Kontrollo sasitë dhe diferencat përpara konfirmimit. Numërimi i papostuar ruhet në skedën e hapur. Mos dil nga faqja derisa të përfundosh.
- Artikujt që mungojnë në listë nuk ndryshojnë. Për një artikull që nuk gjendet fizikisht, shtoje në listë dhe vendos zero. Nëse gjendja ka ndryshuar gjatë punës, rifresko dhe rinumëro artikujt përpara postimit.
- Te **Dëmtimet** zgjidh kodin, magazinën, datën, sasinë, arsyen dhe llogarinë e shpenzimit. Regjistrimi krijon dalje me koston e artikullit. Për të parë dokumentin ose për ta anuluar, hape nga historiku.

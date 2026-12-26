# Shitjet dhe dokumentet komerciale

Te **Shitjet → Dokumentet komerciale** zgjidh llojin e dokumentit. Për artikuj me çmim të personalizuar zgjidh fillimisht klientin. Çmimi në rresht është pa TVSH dhe mund të korrigjohet para ruajtjes.

## Nga oferta te pagesa

- Oferta mund të kthehet në profaturë, porosi, fletëdërgesë ose draft fature. Afati i ofertës tregon vlefshmërinë dhe nuk bartet si afat pagese.
- Profatura mund të kthehet në porosi, fletëdërgesë ose draft fature. Në PDF shfaqen llogaritë bankare sipas cilësimeve të faturës.
- Porosia mund të kthehet në fletëdërgesë ose draft fature. Fletëdërgesa ka vende për nënshkrimet e dorëzimit dhe pranimit.
- Çdo dokument mund të ketë vetëm një pasues aktiv. Konvertimi bart të gjithë rreshtat. Për korrigjim anulo dokumentin e fundit dhe krijoje sërish.
- Hap draftin, verifiko datën, afatin, magazinën dhe çmimet dhe lësho faturën. Vetëm lëshimi bën postimin dhe daljen e stokut. Mos regjistro të njëjtën dalje manualisht. Regjistro pagesën përmes bankës ose arkës.
- Përdor **Hap PDF** për printim. Dërgimi me email kërkon lejen për lëshim faturash dhe SMTP të konfiguruar. Kur mungon SMTP, sistemi tregon se mesazhi vetëm u regjistrua.

## Faturimi periodik

Zgjidh faturim mujor ose vjetor dhe datën e parë nga sot e tutje. Sistemi kontrollon në nisjen e API-së dhe çdo 15 minuta. Gjeneron vetëm drafte, me çmimet e ruajtura në plan dhe afatin e pagesës të matur në ditë. Dita 31 zhvendoset te dita e fundit e muajve më të shkurtër dhe rikthehet në muajt që kanë 31 ditë. Nëse krijuesi humb lejen për krijimin e faturave, plani nuk gjeneron drafte të reja.

Për ndryshim çmimi ndalo planin dhe krijo një të ri. Ndalimi ruan historikun. Fshirja e një drafti periodik nuk e rigjeneron atë për të njëjtën periudhë. Për të ndalur kontrollin automatik në një instalim, vendos `SALES_SCHEDULER=false`.

## Çmimet, kreditë dhe historiku

- Përdoruesi me lejen për menaxhim partnerësh mund të caktojë çmimin e artikullit për klientin dhe limitin e kreditit. Fusha bosh e heq vlerën. Limiti zero kërkon konfirmim për çdo shitje që krijon borxh.
- Limiti kontrollohet në lëshimin e faturës së shitjes, duke përfshirë borxhin e papaguar. Përdoruesi me leje lëshimi mund të konfirmojë tejkalimin.
- Për historikun zgjidh artikullin dhe, sipas dëshirës, klientin. Lista përfshin faturat e shitjes të lëshuara dhe tregon veçmas çmimin, zbritjen dhe normën e TVSH-së.

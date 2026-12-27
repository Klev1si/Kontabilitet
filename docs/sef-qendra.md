# Qendra e testimit ATK

Hape `/sef` me profilin personal të aktivizuar. Zgjidh serinë sipas datës, versionit, degës dhe POS-it. Për një POS të ri kryej fillimisht regjistrimin dhe katër hapat bazë. Seria ekzistuese vazhdon pa riregjistrim. Të dhënat e qendrës ruhen në profilin e enkriptuar. Fshirja e profilit fshin edhe evidencën lokale.

1. **Skenarët → Simulo ndërprerjen**. Simulimi përdor çelësa të përkohshëm dhe një radhë në memorie për dy kuponë. Prit dy në radhë, dy të përpunuar, një përsëritje të ndaluar dhe zero të mbetur. Nuk kontakton ATK dhe nuk provon ndërprerjen fizike të internetit.
2. **Krahaso me ATK**. Për secilin ID kuponi, kopjo nga portali numrin e transaksionit si tekst, llojin, totalin, TVSH-në dhe zbritjen. Përdor shuma pozitive me presje ose pikë. Historiku ruan çdo kontroll, ndërsa treguesi i përputhjeve përdor rezultatin e fundit për kupon. Kuponët jashtë serisë nuk përfshihen.
3. **Skenarët → Dërgo**. Vetëm pas konfirmimit dërgohet një kupon te mjedisi i shfaqur. Prova e zgjeruar nis nga seria e fundit me katër kuponë. Shitja 2,90 € kombinon rrumbullakimin e 3 × 0,3333 €, TVSH 0%, 8%, 18% dhe zbritjen 0,10 €. Kthimi i pjesshëm 1,00 € referon shitjen dhe kthen vetëm artikullin me 18%. Bilanci i serisë bëhet 1,90 €. Kontrollo secilin rezultat në portal. Për rezultat të paqartë kontrollo portalin pa ridërguar.
4. **Prova manuale**. Regjistro vëzhgimet për letrën dhe QR, raportet X/Z, ndërprerjen reale dhe rakordimin ditor. Kryej këto prova veçmas në pajisjet përkatëse. Shmang identifikuesit personalë në shënime.
5. **Raporti**. Shkarko tekstin për serinë e zgjedhur dhe ruaje privatisht. Përmban numrat e kuponëve, transaksionet dhe shënimet. Raporti është evidencë e brendshme. Nuk lëshon certifikatë dhe nuk dorëzon aplikim.

Për zhvillim përdor `test/sef-retest.e2e.ts` me PostgreSQL të izoluar dhe `deploy/check-sef-center.cjs` me `SEF_URL` të drejtuar te ndërtimi lokal i aplikacionit. Testet përdorin shërbime të simuluara.

# Fältplan – teknisk dokumentation

Det här dokumentet beskriver hur Fältplan är byggt: arkitektur, datamodell, planeringsmotorn, restider, lagring, inloggning, plattformens morgonrapport, drift och test.

Varför saker är gjorda som de är finns i [DESIGNBESLUT.md](DESIGNBESLUT.md). Underlaget från branschen finns i [RESEARCH.md](../RESEARCH.md).

## Innehåll

1. [Översikt](#1-översikt)
2. [Kom igång](#2-kom-igång)
3. [Arkitektur](#3-arkitektur)
4. [Katalogstruktur](#4-katalogstruktur)
5. [Datamodell](#5-datamodell)
6. [Tidsuppskattning](#6-tidsuppskattning)
7. [Planeringsmotorn](#7-planeringsmotorn)
8. [Restider och geokodning](#8-restider-och-geokodning)
9. [Lagring](#9-lagring)
10. [Supabase](#10-supabase)
11. [Kalender](#11-kalender)
12. [Gränssnittet](#12-gränssnittet)
13. [Test och kvalitet](#13-test-och-kvalitet)
14. [Drift](#14-drift)
15. [Plattformen och morgonrapporten](#15-plattformen-och-morgonrapporten)
16. [Offline och synk](#16-offline-och-synk)
17. [Support för leverantören](#17-support-för-leverantören)
18. [Beläggning och lediga tider](#18-beläggning-och-lediga-tider)
19. [Planering som tjänst](#19-planering-som-tjänst)
20. [Begränsningar och nästa steg](#20-begränsningar-och-nästa-steg)
21. [Säkerhet](#21-säkerhet)
22. [Inloggning, roller och inbjudan](#22-inloggning-roller-och-inbjudan)
23. [Flera kontor](#23-flera-kontor)
24. [Kontroller i formulären](#24-kontroller-i-formulären)
25. [Det som hittades när appen provades på riktigt](#25-det-som-hittades-när-appen-provades-på-riktigt)
26. [Säkerhetskopior](#26-säkerhetskopior)

---

## 1. Översikt

Fältplan är en webbapp för schemaläggning hos sol- och installationsfirmor med 10–20 tekniker, ibland från flera kontor. Flödet ser ut så här:

1. Planeraren lägger in ett jobb: typ, kund, adress och omfattning (till exempel antal paneler).
2. Appen räknar ut hur lång tid jobbet tar från standardtider per moment.
3. Planeringsmotorn väljer tekniker, dag och ordning. Den tar hänsyn till behörigheter, arbetstider, restid på vägnätet och kundens önskemål.
4. Teknikern ser sin dag i telefonen, navigerar till kunden, bockar av egenkontrollen och markerar jobbet klart.

Appen finns i två lägen som delar samma data. **Enkel** har tre flikar. **Pro** lägger till en planeringstavla med drag och släpp, en karta, en jobblista och inställningar. Ett tredje läge, **Plattform**, är för leverantören som driver tjänsten åt många firmor: en morgonrapport, alla firmor, hjälpärenden, felloggen och verktyg för att rätta det som är fel hos en firma (avsnitt 15 och 17).

Appen fungerar utan nät. Allt sparas först på enheten och synkas när nätet finns (avsnitt 16). Teknikerna når supporten med en hjälpknapp som också fungerar offline.

Appen finns i två former. **Demon** är en enda HTML-fil utan inloggning, med påhittade firmor. **Driften** ligger på https://faltplan.pages.dev, kopplad till Supabase, med inloggning bara genom inbjudan (avsnitt 14 och 22).

|                   |                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------- |
| Språk             | TypeScript (strict)                                                                |
| Gränssnitt        | React 18                                                                           |
| Bygg              | Vite 6                                                                             |
| Test              | Vitest                                                                             |
| Server (valfritt) | Supabase: Postgres med radnivåsäkerhet, Auth, Realtime, Storage och Edge Functions |
| Ruttdata          | OSRM (OpenStreetMap) eller Google Routes API                                       |
| Plattformar       | Telefon, surfplatta och dator i webbläsaren                                        |
| Hosting           | Cloudflare Pages, med en liten `_worker.js` för filtyper och säkerhetshuvuden      |

## 2. Kom igång

Kräver Node 20 eller senare.

```bash
npm install
npm run dev            # utvecklingsserver på http://localhost:5173
npm run check          # typkontroll, lint och alla tester
npm run build          # produktionsbygge i dist/
npm run build:single   # hela appen i en HTML-fil i dist-single/ (demo)
npm run format         # formaterar koden med Prettier
```

Utan miljövariabler sparas allt i webbläsaren. Första gången fylls appen med exempeldata: 14 tekniker och 176 jobb på riktiga gator runt Stockholm, ungefär två veckors arbete. Tio av teknikerna utgår från firmans lager i Sundbyberg.

**Miljövariabler** (i `.env.local`, eller `.env.production.local` för produktionsbygget):

| Variabel                 | Betydelse                                        |
| ------------------------ | ------------------------------------------------ |
| `VITE_SUPABASE_URL`      | Supabase-projektets adress. Slår på serverläget. |
| `VITE_SUPABASE_ANON_KEY` | Projektets publika nyckel.                       |

## 3. Arkitektur

Koden är delad i tre lager. Beroenden går bara nedåt.

```
┌──────────────────────────────────────────────┐
│ ui/      React: vyer, komponenter, store     │
├──────────────────────────────────────────────┤
│ data/    Lagring, synk, kö: demo eller Supabase │
├──────────────────────────────────────────────┤
│ core/    Domänen: modell, planering, restid  │
│          Inget React, ingen webbläsare        │
└──────────────────────────────────────────────┘
```

- **`core/`** är ren TypeScript utan beroenden till React eller webbläsaren. Den går att köra i Node, i en Web Worker eller i en Edge Function. Alla tester ligger här.
- **`data/`** sparar på enheten och synkar med en server bakom gränssnittet `Remote`, som har två implementationer: demons server i webbläsaren och Supabase. Appen vet inte vilken den pratar med.
- **`ui/`** håller tillståndet i en hook (`useStore`) och renderar vyerna.

### Dataflöde vid en ändring

```
användaren sparar ett jobb
      │
      ▼
store.update(fn, { replan: true })
      │
      ├─► commit(state)            ändringen syns direkt och sparas på enheten (fördröjt 300 ms)
      │       └─► SyncRepo         synkar med servern när nätet finns, slår ihop krockar
      │
      ├─► planClient.plan(state)   ui/planClient.ts  skickar till planeringstråden (Web Worker)
      │       └─► applyPlan(...)   core/plan.ts      planerar och skriver tillbaka besöken
      │             └─► planAll    core/scheduler/   ren funktion, ändrar inte indata
      │
      ├─► svaret kommer            gammalt svar slängs, ändringar under tiden läggs ovanpå
      │                            (rebaseState), sedan commit igen
      │
      └─► fillTravel()             i bakgrunden: hämtar saknade restider från vägnätet,
                                   planerar om om det kom nya
```

Planeringen är **synkron och deterministisk**. Samma indata ger alltid samma plan. Allt som tar tid, som nätverksanrop för restider och adresser, sker före eller efter, aldrig under planeringen.

## 4. Katalogstruktur

```
src/
  core/
    types.ts              Datamodellen
    catalog.ts            Jobbtyper, standardtider, egenkontroll, standardinställningar
    estimate.ts           Tidsuppskattning och jämförelse med verklig tid
    dates.ts              Datum, tid och svenska helgdagar
    geo.ts                Geokodning (ortlista och Nominatim) och restid för en sträcka
    routing.ts            Restidscache, OSRM-klient och vägens form för kartan
    roadLegs.ts           Dagens sträckor i körordning, för Googles restider
    roaddata.ts           Inbyggd vägdata (genererad, se avsnitt 8)
    ics.ts                Kalenderexport (.ics och Google Kalender-länk)
    jobs.ts               Skapa jobb, checkPin (handflytt), exempeldata och tom firma
    validate.ts           Kontroll av jobbets datum, tidsfönster och egen tid, för båda formulären
    capacity.ts           Beläggning per tekniker och dag, lediga tider och jobb som kan tas tidigare
    plan.ts               applyPlan: planerar och skriver tillbaka besöken. Liten, så att
                          planeringstråden inte behöver ta med vägdata eller exempeldata.
    sync.ts               Sammanslagning av enhetens och serverns data, med reglerna per fält
    support.ts            Supportens åtgärder, förslag per fynd, förhandsvisning och ångra
    scheduler/
      index.ts            planAll, buildRoutes och reglerna för fasta jobb
      planner.ts          Planner: insättning, förbättring och resultat
      timing.ts           Tidsättning av rutter och dagar
      costs.ts            Alla vikter i kostnadsfunktionen
      types.ts            Planerarens interna typer
    ops/
      types.ts            Händelser, planeringskörningar, fynd och rapportens form
      checks.ts           Kontrollerna, en ren funktion per område, och alla gränsvärden
      report.ts           Morgonrapporten: status per firma, topp tre, feltrend, text
      demoPlatform.ts     25 påhittade kundfirmor med inlagda avvikelser
      ops.test.ts         Tester för kontrollerna, integriteten och serverns rapport
    core.test.ts          Tester för planeringen
    scale.test.ts         Tester för utgångspunkten, större firmor och planerarens tid
    sync.test.ts          Tester för synkreglerna
    support.test.ts       Tester för supportens åtgärder och tillgång
    address.test.ts       Tester för adresser utan ort
    offices.test.ts       Tester för flera kontor och förklaringen "för långt bort"
    pin.test.ts           Tester för handflytt till ledig dag, frånvaro och fel behörighet
    validate.test.ts      Tester för kontrollerna i formulären
  data/
    repo.ts               Väljer demo eller Supabase, och supportens väg in i en annan firma
    auth.ts               Inloggningen: klienten, användarens roll, utloggning som tömmer enheten
    syncRepo.ts           Lagring som fungerar offline och synkar när nätet finns
    demoRemote.ts         Demons server i webbläsaren (varje flik är en egen enhet)
    outbox.ts             Kö för ärenden och loggar som skickas när nätet finns
    connectivity.ts       Är enheten online? I demon också "låtsas offline"
    rows.ts               Översättning mellan appens typer och databasens rader, och rebaseState
    supabase.ts           Supabase: synk, restider, kö, support
    support.ts            Supportens data (ärenden, tillgång, logg, meddelanden), demo och gränssnitt
    appUpdate.ts          Service worker och "Ny version"
    telemetry.ts          Felloggen och planeringskörningarna i appen
  server/
    morningReport.ts      Morgonrapportens kärna för servern (byggs till en fil)
  ui/
    App.tsx               Skal, lägen, navigering och rutan för en firma utan tekniker
    auth/                 Inloggningen: AuthGate, lösenord och inbjudan, tvåstegsinloggning
    store.ts              useStore: tillstånd, planering och sparande
    trafficLegs.ts        Hämtar Googles restider för dagens rutter och planerar om
    planClient.ts         Skickar planeringen till en egen tråd. Planerar i sidan om tråden saknas.
    planWorker.ts         Planeringstråden (Web Worker)
    hooks.ts              Nätstatus, synkstatus och supportens data för vyerna
    styles.css            All styling, med färgvariabler för ljust och mörkt läge
    components/           Små återanvändbara delar: chips, dagväljare, kontroller, ark, notis
    lib/                  Hjälpfunktioner för UI: filer, adressökning medan man skriver, jobbinformation
    views/                En fil per vy, plus board/, settings/ (bland annat inloggningar, Google
                          Kalender och säkerhetskopior) och platform/
build/
  serviceWorker.ts        Skapar sw.js vid bygget, så att appen startar utan nät
  pagesWorker.mjs          Läggs som _worker.js på Cloudflare Pages: filtyp och säkerhetshuvuden
supabase/
  migrations/             Databasschema med RLS, drifttabeller, support, schemalagda jobb,
                          medlemmar, tabellrättigheter, tvåstegskrav, kontor, Google och
                          säkerhetskopior
  functions/
    _shared/              Delat: nycklar, inloggad användare, CORS
    invite-member/        Bjuder in personal till en firma
    road-legs/            Googles restider med trafik för dagens färdiga rutter
    google-calendar/      Kopplar firmans Google-konto och håller teknikernas kalendrar i takt
    morning-report/       Morgonrapporten kl 05:30
  tests/rls.cjs           Prövar varje rolls rättigheter mot en tom Postgres (npm run test:db)
docs/                     Den här dokumentationen och designbesluten
```

## 5. Datamodell

Hela tillståndet är ett `AppState`-objekt (`core/types.ts`).

```ts
interface AppState {
  version: 1;
  settings: Settings; // planeringsparametrar
  techs: Technician[];
  jobTypes: JobType[];
  jobs: Job[];
  partners: string[]; // uppdragsgivare, för filter och förslag
  seq: number; // räknare för jobbnummer (J-1001, J-1002 ...)
}
```

### Technician

| Fält                   | Beskrivning                                       |
| ---------------------- | ------------------------------------------------- |
| `skills`               | Behörigheter, till exempel `el`, `sol`, `batteri` |
| `skillExpiry`          | Sista giltiga dag per behörighet, om den går ut   |
| `home`                 | Hemadress                                         |
| `fromBase`             | Börjar och slutar dagen vid ett av firmans kontor |
| `officeId`             | Vilket kontor. Saknas det gäller huvudkontoret.   |
| `workStart`, `workEnd` | Arbetstid i minuter efter midnatt                 |
| `workDays`             | Veckodagar, 1 = måndag                            |
| `absences`             | Datum då teknikern är borta                       |
| `active`               | Inaktiva tekniker planeras inte                   |

Var dagen börjar avgörs av `startOf(tech, settings)`. Har teknikern `fromBase` börjar dagen på kontoret: det i `settings.offices` som `officeId` pekar på, annars huvudkontoret `settings.base`. Annars börjar dagen hemma. Allt som räknar resor använder den: planeraren, kontrollerna, kartan, schemat och Min dag.

Större firmor hämtar ofta bil och material på ett lager och tar jobb i två eller tre kommuner runt det. Andra låter teknikerna åka hemifrån. Därför är valet per tekniker och inte per firma.

### JobType

En mall för en sorts jobb. `tasks` är moment med fast tid och eventuellt tid per enhet. `checklist` är egenkontrollen. `crew` är antal tekniker (1 eller 2). `skills` är behörigheterna som krävs.

### Job

| Fält                         | Beskrivning                                                                 |
| ---------------------------- | --------------------------------------------------------------------------- |
| `tasks`                      | En kopia av typens moment med antal. Ändras typen påverkas inte gamla jobb. |
| `manualMinutes`              | Egen tidsuppskattning som går före den beräknade                            |
| `crew`                       | 1 eller 2 tekniker                                                          |
| `priority`                   | 1 akut, 2 normal, 3 kan vänta                                               |
| `earliest`, `deadline`       | Tidigaste och senaste datum                                                 |
| `window`                     | Kundens önskade starttid, till exempel 08:00–10:00                          |
| `status`                     | `ny`, `planerad`, `pagar`, `klar`, `avbokad`                                |
| `locked`, `pin`              | Låst jobb. `pin` är en handflyttad tid och tekniker.                        |
| `assignment.visits`          | Planerade besök. Ett flerdagarsjobb har ett besök per dag.                  |
| `unplannedReason`            | Varför jobbet inte fick plats                                               |
| `checklist`, `photos`, `log` | Egenkontroll, foton och historik                                            |
| `startedAt`, `finishedAt`    | Faktisk tid. Används för att kalibrera standardtiderna.                     |

### Visit

```ts
interface Visit {
  techIds: ID[]; // en eller två tekniker
  date: ISODate; // 'YYYY-MM-DD'
  start: Minutes; // minuter efter midnatt
  end: Minutes; // inklusive eventuell lunch på plats
  dur?: Minutes; // arbetstid utan lunch
  travelBefore: Minutes;
  kmBefore: number;
  part: number; // 0-baserad dag i ett flerdagarsjobb
  parts: number;
}
```

Tider lagras som minuter efter midnatt och datum som strängar. Då finns inga tidszonsproblem i planeringen. Tidszon behövs först i kalenderexporten (Europe/Stockholm).

## 6. Tidsuppskattning

`estimateMinutes(job)` i `core/estimate.ts`:

```
tid = summan av (fast tid + tid per enhet × antal) för alla moment
    avrundat uppåt till närmaste 5 minuter, minst 15 minuter
```

En egen tid (`manualMinutes`) går före. Standardtiderna ligger i `core/catalog.ts`:

| Jobbtyp                       | Standard                                | Lag |
| ----------------------------- | --------------------------------------- | --- |
| Platsbesök                    | 60 min                                  | 1   |
| Solceller, 16 paneler         | 285 min + 10 min per panel = 7 h 25 min | 2   |
| Batteri                       | 4 h                                     | 1   |
| Laddbox, 20 m kabel           | 150 min                                 | 1   |
| Service och felsökning        | 90 min                                  | 1   |
| Värmepump                     | 5 h                                     | 2   |
| Byte av elcentral, 10 grupper | 4 h                                     | 1   |

**Kalibrering.** `actualVsEstimate(jobs)` jämför uppskattad tid med faktisk tid (`startedAt` till `finishedAt`) per jobbtyp. Under Inställningar → Jobbtyper visas snittet. Med en knapp skalas typens moment om med kvoten.

## 7. Planeringsmotorn

### 7.1 Problemet

Det här är ruttplanering med tidsfönster (Vehicle Routing Problem with Time Windows, VRPTW). Ovanpå det finns krav från branschen:

| Krav                      | Hur det hanteras                                                                                                             |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Behörigheter              | Bara lag där behörigheterna täcks provas. Ett par räcker om de tillsammans har dem.                                          |
| Två tekniker samtidigt    | Besöket ligger i båda rutterna och får samma starttid (se 7.4).                                                              |
| Flerdagarsjobb            | Delas på arbetsdagar i följd med samma lag. Helger och helgdagar hoppas över.                                                |
| Arbetstid, lunch, övertid | Varje rutt tidsätts från arbetsdagens start. Att komma hem efter arbetstid plus tillåten övertid räknas som en överträdelse. |
| Helgdagar och frånvaro    | `availableOn(tech, date)`                                                                                                    |
| Kundens tidsfönster       | Starttiden får inte ligga efter fönstrets slut.                                                                              |
| Tidigast och senast       | Dagar före `earliest` hoppas över. `deadline` är hård, utom när jobbet annars inte får plats.                                |
| Lovade tider              | Jobb inom frysperioden (standard idag) får glida högst 15 minuter.                                                           |
| Handflyttade jobb         | Ligger fast. Tiden får glida högst 5 minuter.                                                                                |
| Prioritet                 | Akuta jobb planeras först och har högt straff per dag de skjuts.                                                             |
| Önskad tekniker           | Ett avdrag i kostnaden när den teknikern får jobbet                                                                          |

### 7.2 Flödet

`planAll(state, { from, nowMin })` i `scheduler/index.ts`:

1. **Fasta jobb läggs in först** (`fixedKind`):
   - _handflyttad:_ låst med `pin`.
   - _påbörjad:_ status `pagar` eller `klar`, eller låst med en befintlig plan.
   - _lovad:_ första besöket ligger inom frysperioden.
2. **Missade jobb.** Ett jobb som skulle ha gjorts före `from` men aldrig påbörjades (`isStale`) planeras om framåt, även om det var låst.
3. **Jobb som redan hade en dag läggs tillbaka** (`Planner.keep`): samma lag, samma dag och samma ordning i rutten, om det går utan nya överträdelser. Kunden kan ha fått tiden, så den ska inte ändras för att ett annat jobb kom in. Går det inte längre, till exempel för att teknikern blivit sjuk, planeras jobbet om i nästa steg.
4. **Övriga jobb sorteras:** prioritet, sedan sista datum, sedan storlek (tid × antal tekniker), sedan tidigaste datum och sist skapelsetid. De största och mest bundna jobben går först, eftersom de är svårast att få plats med.
5. **Billigaste insättning** (`Planner.insert`). För varje jobb provas:

   - varje dag i planeringsperioden,
   - varje lag som får göra jobbet,
   - varje position i lagets rutter.

   En position godkänns bara om den inte ger nya överträdelser. Det billigaste alternativet väljs.

6. **Brådskande jobb får knuffa** (`Planner.bump`). Ett nytt akut jobb, eller ett med sista datum inom fem dagar, som inte fick plats första möjliga dag provas på en plats där ett mindre brådskande jobb ligger de två första dagarna. Det andra jobbet läggs in där det är billigast. Bara ett jobb knuffas, och bara om helheten blir bättre.
7. **Förbättring**, två varv:
   - **2-opt:** vänd ordningen på en bit av en rutt om körningen blir kortare. Bitar med fasta besök rörs inte.
   - **Omflyttning:** lyft ut ett jobb i taget och lägg in det igen där det är billigast, samma dag eller tidigare. Ändringen behålls bara om totalkostnaden sjunker.
8. **Resultat:** besök per jobb, jobb som bara fick plats efter sitt sista datum, och jobb som inte fick plats med en förklaring.

### 7.3 Kostnadsfunktionen

Alla vikter är uttryckta i minuter körning och finns samlade i `scheduler/costs.ts`.

| Del                   | Värde                             | Betydelse                                                                                      |
| --------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------- |
| Extra körning         | faktiska minuter                  | Hur mycket längre dagen blir av jobbet                                                         |
| Straff per dag framåt | akut 400, normal 90, kan vänta 45 | Ett normalt jobb läggs hellre idag än imorgon om det kostar mindre än 90 minuter extra körning |
| Efter sista datum     | 1000 + 200 per dag                | Används bara när jobbet inte får plats före                                                    |
| Extra uppdelning      | 400                               | Ett jobb delas inte på fler dagar än nödvändigt                                                |
| Önskad tekniker       | −60                               |                                                                                                |
| Beläggning            | 0,05 × redan bokad tid            | Sprider jobben jämnt när allt annat är lika                                                    |
| Flytta till annan dag | 150                               | Ett jobb som redan har en dag flyttas bara om det sparar mycket                                |
| Byta tekniker         | 40                                | Kunden och teknikern kan ha pratat ihop sig                                                    |

### 7.4 Tidsättning av en dag

`timeRoute` och `timeDay` i `scheduler/timing.ts`:

- **Första besöket:** teknikern åker från sin startpunkt (hemma eller firmans utgångspunkt, se avsnitt 5) så att hen är framme när jobbet börjar, i stället för att vänta på plats. Dagen slutar på samma plats.
- **Lunch:** tas vid lunchtid (standard 11:30, 30 min). Antingen innan teknikern åker vidare, under väntetid på plats, eller på plats om besöket pågår över lunch.
- **Starttid:** den senaste av ankomst, kundens fönster, låst tid och tvåmannasynk.
- **Överträdelser** mäts i minuter: sen start plus tid efter arbetsdagens slut. Det gör att en redan överfull dag inte kan fyllas på ännu mer.
- **Två tekniker:** dagen tidsätts, den senaste starttiden för varje tvåmannabesök sparas, och dagen tidsätts igen tills inget ändras. Starttider flyttas bara senare, så det tar slut efter några varv.

### 7.5 Handflytt

`checkPin(state, jobId, pin)` i `core/jobs.ts` provar en handflytt innan den görs. Tavlan och jobbkortet anropar den före varje flytt. Den nekar med en förklaring i två steg:

1. **Dagen går inte** (`pinBlocker`), oavsett klockslag: dagen har varit, det är en helgdag, teknikern jobbar inte den veckodagen, är ledig, är inte aktiv, börjar sin dag senare, eller laget saknar behörighet för jobbet. Planeraren väljer aldrig sådana dagar själv, så en handflytt får inte heller göra det.
2. **Tiden går inte:** den krockar med ett jobb som inte går att flytta, till exempel "krockar med Brf Tureberg", eller någons dag blir längre än arbetstid plus övertid.

### Förklaringen när ett jobb inte får plats

`explain` i `planner.ts` väljer den mest konkreta orsaken, i den här ordningen: ingen tekniker har behörigheten, adressen ligger så långt bort att resan dit och hem tar nästan hela dagen ("ligger ca 6 h bort för närmaste tekniker"), tidsfönstret ligger före eller efter arbetsdagen, jobbet är längre än hela perioden, tidigaste datum ligger efter perioden, och sist det allmänna "får inte plats inom 21 dagar". Avståndet prövas mot resan, inte mot jobbets längd, eftersom stora jobb delas på flera dagar.

### 7.6 Stabilitet

En plan som ändras varje gång något nytt kommer in går inte att använda: kunderna har fått tider och teknikerna har planerat sin vecka. Före steg 3 och flyttkostnaderna ovan flyttade ett nytt solcellsjobb i demofirman 15 andra jobb till en annan dag eller tekniker. Nu flyttar fem nya jobb i rad inget redan planerat jobb, och ett akut jobb flyttar ett till tre. Testerna i `scale.test.ts` håller fast vid det.

Den som vill börja om kan låsa upp jobben och planera om. Supportens åtgärder följer samma idé och flyttar bara de berörda jobben (avsnitt 17.3).

### 7.7 Prestanda

En firma har 10–20 tekniker och ett par veckors jobb inbokade. Planeringen körs vid varje ändring, så den måste vara snabb även då.

Uppmätt på en vanlig dator, 21 dagar framåt med två förbättringsvarv. Omplanering är det vanliga fallet: jobben har redan en dag och något har ändrats.

| Firma                                      | Tekniker | Öppna jobb | Från noll | Omplanering |
| ------------------------------------------ | -------- | ---------- | --------- | ----------- |
| Egna demofirman                            | 14       | 176        | 0,21 s    | 0,11 s      |
| Firma C (tre kommuner)                     | 17       | 151        | 0,12 s    | 0,09 s      |
| Firma L                                    | 20       | 138        | 0,20 s    | 0,08 s      |
| Firma R                                    | 20       | 258        | 0,16 s    | 0,14 s      |
| Firma U (många flerdagarsjobb med två man) | 19       | 123        | 0,84 s    | 0,32 s      |

Den första versionen av planeraren tog 4,4 s för den egna firman från noll.

Det som gjorde skillnad:

- **Rutterna ligger per dag.** Att hämta en dags rutter var förut en sökning genom alla tekniker och alla dagar.
- **Bara det som påverkas räknas om.** Ett tvåmannabesök kopplar ihop två rutter, så att deras starttider hänger ihop. När ett jobb provas på en plats tidsätts bara de rutter som hänger ihop med den rutten (`component`), inte hela dagen.
- **Dagens körning sparas.** Den totala körningen per dag räknas en gång och räknas om bara för den dag som ändrats.
- **Lag som får göra jobbet sparas** per kombination av behörigheter, så att samma par inte provas fram varje gång.
- **Restiden sparas per adresspar** (`travelBetween`). Den frågas tusentals gånger per planering. Svaret gäller tills inställningarna eller restidscachen ändras.
- **Omflyttningen provar bara samma dag eller tidigare.** En senare dag kostar minst en dags straff och lönar sig nästan aldrig.
- **Jobb som redan har en dag läggs tillbaka direkt** (avsnitt 7.6). Det steget tar några millisekunder.

En genväg provades och togs bort: att bara pröva de 12 bästa paren per dag för tvåmannajobb. Då fick upp till 18 jobb per firma ingen plats. Snabbare men sämre plan är fel avvägning.

**Planeringen i en egen tråd.** Även 0,3 s är märkbart om skärmen låser sig vid varje ändring, och en telefon är flera gånger långsammare än en dator. Därför körs planeringen i en Web Worker (`ui/planWorker.ts`):

1. Ändringen visas direkt. Knappen visar "Planerar …".
2. Tråden får tillståndet och de restider den inte har fått än.
3. Kommer en ny ändring som också ska planeras innan svaret, slängs det gamla svaret.
4. Har användaren ändrat något annat under tiden, läggs den ändringen ovanpå planen med samma sammanslagning som synken använder (`rebaseState`).
5. Går tråden inte att starta, till exempel om sidan inte tillåter det, planeras det som förut i sidan. Testet `planClient.test.ts` prövar den vägen.

## 8. Restider och geokodning

### 8.1 Restid

Planeraren behöver tusentals restider per körning och måste vara synkron. Därför hämtas restider i förväg som en matris (alla punkter till alla punkter) och läggs i en cache (`TravelCache` i `core/routing.ts`). Planeraren läser bara ur cachen.

```
restid = körtid från vägnätet × trafikpåslag + tid för parkering och lastning (5 min)
```

| Källa                           | När                              | Anmärkning                                                                                           |
| ------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Inbyggd vägdata (`roaddata.ts`) | Alltid                           | Körtider mellan demo-adresserna och 67 orter runt Stockholm, plus vägens form mellan demo-adresserna |
| OSRM (`OsrmProvider`)           | Utan Supabase, när det finns nät | Anropas direkt från webbläsaren. Ingen nyckel. Högst 90 punkter per anrop.                           |
| Google Routes (`road-legs`)     | Med Supabase, dagens rutter      | Bara sträckorna teknikerna kör idag, med trafik vid den tid de körs. Se nedan.                       |
| Uppskattning                    | När en sträcka saknas            | Fågelvägen × 1,3 med 35 km/h de första 10 km och 75 km/h därefter. Visas med ≈ i schemat.            |

`ensureTravel(points)` hämtar bara sträckor som saknas. När nya sträckor kommit planerar appen om. Går källan inte att nå väntar den fem minuter innan den försöker igen. Cachen sparas i webbläsaren.

**Googles restider bara för dagens färdiga rutter.** En hel matris med Google skulle kosta pengar: demofirmans cirka 190 punkter är 36 000 sträckor, och Google ger 5 000 gratis i månaden. Därför planeras allt med OpenStreetMap, och när planen är klar hämtas Googles restid med trafik bara för de sträckor som teknikerna faktiskt kör idag: hemifrån eller från kontoret till första jobbet, mellan jobben och hem. Det är några få per tekniker och dag.

1. `dayLegs(state, date)` i `core/roadLegs.ts` tar fram dagens sträckor i körordning, med avgångstid.
2. `refreshTrafficLegs` i `ui/trafficLegs.ts` skickar de som saknas, och inte redan har körts, till Edge Function `road-legs`. Bara planerarens enhet frågar.
3. `road-legs` anropar Googles `computeRoutes` med `TRAFFIC_AWARE` och avgångstiden.
4. Svaren läggs i cachen som exakta restider (`TravelCache.setExact`). De går före OpenStreetMap för just de sträckorna och får inget eget trafikpåslag, eftersom trafiken redan finns i dem.
5. Ändras en restid med två minuter eller mer planeras dagen om. Schemat och Min dag visar "med trafik" vid de sträckorna.

Tiderna sparas på enheten till midnatt. En sträcka som Google inte svarar på frågas inte om igen samma dag.

**Spärrarna som gör att det aldrig kostar något:**

| Spärr                    | Var                                        | Gräns                                                                          |
| ------------------------ | ------------------------------------------ | ------------------------------------------------------------------------------ |
| Gemensamt tak per månad  | `add_route_usage_month` i databasen        | 4 000 sträckor för alla firmor tillsammans, under Googles 5 000 gratis         |
| Tak per firma och dag    | `add_route_usage`                          | 300 sträckor                                                                   |
| Bara servern har nyckeln | Supabase-hemligheten `GOOGLE_MAPS_API_KEY` | Nyckeln når aldrig webbläsaren och är begränsad till Routes API i Google Cloud |
| Googles provkonto        | Google Cloud                               | Drar aldrig pengar automatiskt. Det krävs en egen uppgradering till betalkonto |

Taket räknas upp innan Google anropas. När det är nått svarar funktionen 429, appen slutar fråga för dagen och planen står kvar med OpenStreetMaps restider.

**Hur `roaddata.ts` togs fram.** Den inbyggda datan genererades en gång med ett skript:

1. Demo-adresserna slogs upp i Nominatim. Positionen är gatans mitt.
2. Körtid och körsträcka mellan alla punkter hämtades från OSRM:s table-API.
3. Vägens form mellan demo-adresserna hämtades från OSRM:s route-API.
4. Allt packades som base64-kodade `Uint16Array` (minuter och km gånger 10) och polylines.

Datan kommer från OpenStreetMap (ODbL).

### 8.2 Geokodning

`geocodeLocal(text)` fungerar utan nät och provar i den här ordningen:

1. **Känd gata** (`streetKey`, till exempel `björkvägen|täby`). Husnummer och postnummer ignoreras.
2. **Ort i adressen**, ur en lista med cirka 130 svenska orter, mest runt Stockholm. Orten som står sist vinner.
3. **Postnummerområde** (de två första siffrorna).

`geocodeOnline(text)` slår upp adressen i Nominatim (OpenStreetMap) när det finns nät. Den ger exakt läge när husnumret finns, annars gatans mitt, annars ortens mitt. Orten behövs för adresser utanför ortlistan. Svaren sparas för sessionen, så att samma adress inte slås upp två gånger.

**Utan ort söker den inte alls** (`hasTown`). "Svanvägen 12" finns i många orter, och sökningen tar då första bästa. Vid första provet hamnade den i Torvalla vid Östersund. Orten räknas som angiven när den står efter ett kommatecken, när ett postnummer finns, eller när en ort ur listan står i texten.

**Medan adressen skrivs** (`useAddressLookup` i `ui/lib/address.tsx`) visas ortlistans svar direkt och nätets svar när användaren slutat skriva i 0,7 sekunder. Under fältet står alltid var adressen hamnade: "Hittade adressen i Strängnäs (exakt läge)". Ligger platsen mer än 15 mil från firmans kontor och teknikernas hem varnar fältet: "Hamnade i Malmö, ca 60 mil från firman. Stämmer orten?". Läget som hittades sparas med jobbet. Sparas jobbet innan sökningen är klar görs den i bakgrunden, och läget byts bara mot ett lika noggrant eller noggrannare.

Positionens precision sparas på adressen (`exakt`, `gata`, `ort`, `postnummer`, `saknas`).

## 9. Lagring

All lagring går genom `SyncRepo` (`data/syncRepo.ts`): spara på enheten först, synka med servern när nätet finns. Servern är utbytbar bakom gränssnittet `Remote`:

```ts
interface Remote {
  kind: 'demo' | 'supabase';
  role(): Promise<Role>;
  pull(): Promise<Rows>;
  push(upsert: Rows, remove: string[], remote: Rows): Promise<void>;
  subscribe?(onChange: () => void): () => void;
}
```

- **`DemoRemote`** är en server i webbläsarens gemensamma lagring. Fliken har sin egen kopia, så två flikar är två enheter.
- **`SupabaseRemote`** läser och skriver tabellerna. En planerare skickar hela rader, en tekniker går via `tech_update_job` med bara sina fält.

Datan delas upp i rader med nycklar (`o`, `t:id`, `y:id`, `j:id`) av `toRows` i `data/rows.ts`. Hur synken slår ihop står i avsnitt 16.

`createBackend()` i `data/repo.ts` väljer Supabase om miljövariablerna finns, annars demon. Supabase-koden laddas med dynamisk import och följer inte med i bygget när den inte används.

Foton skalas ned till högst 800 px och JPEG innan de sparas.

## 10. Supabase

Schemat finns i `supabase/migrations/`:

- `20261204000000_init.sql`: bolag, användare, tekniker, jobb och behörigheter.
- `20261205000000_ops.sql`: felloggen, planeringskörningar, delade restider och morgonrapporten (avsnitt 15).
- `20261205000100_ops_cron.sql`: de schemalagda jobben.
- `20261206000000_support.sql`: hjälpärenden, firmornas tillgång, supportens åtgärder, meddelanden och revisionslogg (avsnitt 17).
- `20261207000000_base.sql`: `technicians.from_base`, om teknikern utgår från firmans utgångspunkt. Adressen ligger i `organizations.settings`.
- `20261208000000_security.sql`: säkerhetsgenomgången, se avsnitt 21. Stramare `tech_update_job`, inga anonyma anrop, tak för restider per firma och dag (`route_usage`).
- `20261209000000_members.sql`: medlemslistan för administratören (`org_members`), uppslag av befintligt konto för inbjudan, och spärrar: en firma blir aldrig utan administratör, och en tekniker kopplas bara till en tekniker i samma firma (avsnitt 22).
- `20261210000000_grants.sql`: tabellrättigheter. Nya Supabase-projekt ger dem inte längre automatiskt. Inloggade får läsa och skriva, radreglerna avgör vilka rader. Anonyma får ingenting.
- `20261211000000_mfa.sql`: plattformsadmin räknas bara med inloggning i två steg (avsnitt 22).
- `20261212000000_report_secret.sql`: morgonrapportens nyckel skapas i Vault och kontrolleras av databasen (avsnitt 15).
- `20261213000000_offices.sql`: `technicians.office_id`, för firmor med flera kontor (avsnitt 23).
- `20261214000000_google_and_backups.sql`: firmans koppling till Google Kalender med krypterad nyckel och utlösaren på `jobs` (avsnitt 11), det gemensamma månadstaket för Googles restider (avsnitt 8.1), och säkerhetskopiorna (avsnitt 26).
- `20261216000000_calendar_hardening.sql`: efter en oberoende granskning. Låset har en ägare, märkningen tas bort först när synken är klar, fel väntar 1, 2, 4 … 60 minuter i stället för varje minut, natten märker firmorna i stället för att synka allt i en körning, en återställning behåller teknikernas kalendrar, och dagens restidstak räknas i svensk tid.
- `20261215000000_calendar_batches.sql`: kalendern i omgångar. Utlösare en gång per sats i stället för per rad, märkning av firmor med många ändringar, cron-jobbet `kalender-ko` varje minut och ett synk-lås per firma (avsnitt 11).

### Tabeller

| Tabell              | Innehåll                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------- |
| `organizations`     | Ett bolag: namn, inställningar (jsonb), partner, jobbräknare                                                  |
| `memberships`       | Användare i bolag med roll: `admin`, `planerare` eller `tekniker`. En tekniker är kopplad till en `tech_id`.  |
| `technicians`       | Teknikerna, plus `google_calendar_id` för kalendersynk, `from_base` och `office_id` för kontoret              |
| `job_types`         | Jobbtyper med moment och egenkontroll                                                                         |
| `jobs`              | Jobben. Planen ligger i `assignment` (jsonb).                                                                 |
| `visits` (vy)       | Ett besök per rad, uppackat ur `jobs.assignment`. Används för behörighet, rapporter och kalendersynk.         |
| `travel_legs`       | Restider som bolagets app redan har hämtat. Läses vid start, så att samma sträcka inte köps två gånger.       |
| `google_links`      | Firmans kopplade Google-konto. Nyckeln är krypterad och syns aldrig för de inloggade, bara e-post och status. |
| `org_snapshots`     | Säkerhetskopiorna, en per firma och natt. Innehållet läses bara av databasens egna funktioner.                |
| `route_usage_month` | Googles restider för alla firmor tillsammans, per månad.                                                      |

Drifttabellerna (`app_events`, `plan_runs`, `daily_reports`, `platform_admins`) beskrivs i avsnitt 15.

### Säkerhet

Alla tabeller har radnivåsäkerhet (RLS) per `org_id`:

- Medlemmar ser sitt bolag.
- Admin och planerare får ändra.
- Tekniker ändrar bara sina egna jobb, och bara status, egenkontroll, moment, foton, anteckningar och tider. Det sker via RPC:n `tech_update_job`, som kontrollerar att teknikern finns med i jobbets besök.

Nya bolag skapas med `rpc('create_organization', { org_name })`, eller av leverantören i SQL-editorn (avsnitt 14). Den som skapar bolaget blir admin.

Foton ligger i en privat bucket, `job-photos`, med en mapp per bolag.

**Testat:** `npm run test:db` kör alla migrationer två gånger mot Postgres 17, med stubbar för Supabases `auth`, `storage`, `cron`, `net` och `vault`, och prövar 106 saker som varje roll får eller inte får göra. Bland annat att ett annat bolag inte ser jobben, att en tekniker bara kan starta och avsluta sina egna jobb, att plattformsadmin utan två steg inte ser något, att en firma inte kan bli utan administratör, att servern får köra sina egna funktioner, att Google-nyckeln aldrig syns för de inloggade, och att bara administratören når säkerhetskopiorna. Migrationerna är också körda mot den riktiga instansen.

### Edge Functions

| Funktion          | Gör                                                                                                                                              | Hemligheter                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `road-legs`       | Googles restider med trafik för dagens färdiga rutter (`computeRoutes`), högst 60 sträckor per anrop, med tak per dag och månad. Se avsnitt 8.1. | `GOOGLE_MAPS_API_KEY`                                 |
| `google-calendar` | Kopplar firmans Google-konto och håller teknikernas kalendrar i takt med planen. Anropas av appen och av databasen. Se avsnitt 11.               | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `APP_URL` |
| `morning-report`  | Morgonrapporten för plattformen. Se avsnitt 15. Kontrollerar nyckeln mot Vault via databasen.                                                    | `RESEND_API_KEY`, `SLACK_WEBHOOK_URL` m.fl. (valfria) |
| `invite-member`   | Firmans administratör bjuder in personal. Skapar kontot med servicenyckeln och lägger in medlemskapet. Se avsnitt 22.                            | `ALLOWED_ORIGINS`, `APP_URL`                          |

## 11. Kalender

- **`.ics` per tekniker eller för alla** (`toICS` i `core/ics.ts`). Den följer RFC 5545:
  - Europe/Stockholm med `VTIMEZONE`.
  - Rader på högst 75 byte, så att å, ä och ö inte delas.
  - Stabila `UID` (jobb och dag), så att en ny import uppdaterar i stället för att dubblera.
- **Google Kalender-länk per besök.** Den öppnar en färdig händelse.
- **Google Kalender**, beskrivet nedan.

### Google Kalender

Firmans administratör trycker **Koppla Google Kalender** under Inställningar → Google Kalender och loggar in med firmans Google-konto. Därefter har varje tekniker en egen kalender där, "Fältplan – namn", med alla planerade besök. Kalendern ändras av sig själv när planen ändras.

**Behörigheten är så snäv som Google tillåter:** `calendar.app.created`. Appen får skapa kalendrar och skriva i dem den själv har skapat, men inte läsa eller ändra något annat i kontot. Händelser som någon lagt in för hand i en Fältplan-kalender tas aldrig bort.

**Kopplingen.**

1. Appen frågar `google-calendar` (`start`) efter adressen till Googles inloggning. Den innehåller ett `state` med firman, användaren och en tidsgräns på 15 minuter, undertecknat med HMAC.
2. Google skickar tillbaka användaren till `https://faltplan.pages.dev/google?code=…&state=…`. Appen läser adressen en gång (`ui/lib/googleCallback.ts`), tar bort den ur adressfältet och öppnar inställningarna.
3. Appen skickar koden till `google-calendar` (`finish`). Funktionen kontrollerar underskriften, att det är samma användare och att hen är administratör, byter koden mot en nyckel och sparar den krypterad (`google_link_save`, `pgp_sym_encrypt` med databasens egen hemlighet ur Vault).
4. Funktionen synkar hela firman i bakgrunden.

**Synken.**

| När                                   | Vad som händer                                                                                                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| När                                   | Vad som händer                                                                                                                                                                              |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------     |
| Högst tio jobb ändras i en sparning   | Utlösarna på `jobs` körs en gång per SQL-sats. De skickar jobbens id och gamla besök i ett enda anrop (`jobs`) via `pg_net`. Bara ändringar som syns i kalendern, bara firmor med koppling. |
| Fler än tio jobb i en sparning        | Firman märks (`google_links.dirty`). Cron-jobbet `kalender-ko` ser märkta firmor varje minut och synkar dem från början.                                                                    |
| Efter en återställning                | En synk av hela firman, i stället för en per jobb.                                                                                                                                          |
| Varje natt kl 02:45                   | Alla kopplade firmor märks (`calendar_nightly`), och minuten synkar dem en i taget från början. Det som missats rättas.                                                                     |
| Knappen "Uppdatera kalendern nu"      | Hela firman, direkt, högst 120 ändringar. Resten tas av nästa minut.                                                                                                                        |

Vid en full synk listas händelserna från igår och framåt i varje kalender. Det som inte längre ska finnas tas bort, det som ändrats skrivs, och det som redan stämmer lämnas. Händelsens id räknas fram ur firma, jobb och dag (SHA-256), så samma besök uppdateras i stället för att dubbleras.

**Googles tak per minut.** Google tillåter ett begränsat antal anrop per minut och användare ("Queries per minute per user"). Provet i drift visade vad som händer utan hänsyn till det: exempeldata lade in 176 jobb på en gång, den gamla utlösaren skickade 176 anrop samtidigt och Google svarade 403. Ett besök av 233 kom inte fram. Därför:

- Funktionen skickar i jämn takt, högst ett anrop var 150:e ms, och högst fyra samtidigt.
- Svarar Google att taket är nått väntar den allt längre, upp till drygt en halv minut, innan den ger upp.
- En körning gör högst 240 ändringar, närmaste dagarna först. Resten märks och tas nästa minut.
- Går en synk fel väntar firman 1, 2, 4 … upp till 60 minuter innan nästa försök. Ett fel som inte går över (Google säger nej av annat skäl än taket) väntar till natten. En utgången koppling försöker inte alls.
- Bara en full synk per firma åt gången. `google_link_begin` ger ett id, och bara samma id kan släppa låset (`google_link_done`). Ett lås som ingen släppt går ut efter sex minuter, längre än en funktion får leva.
- Märkningen tas bort först när synken är klar, och bara om ingen ny ändring kom under tiden. Dör en körning på vägen tas firman om.
- Ändras några jobb medan en full synk pågår märks firman igen, så att en färsk synk rättar det den fulla synken kan ha läst för tidigt.
- Den fulla synken listar bara appens egna händelser (`privateExtendedProperty=faltplan=1`), i svensk tid. Något som lagts in för hand rörs aldrig.
- Natten märker alla firmor, och minuten tar dem en i taget.
- En återställd kopia behåller teknikernas kalendrar. Kopplas firman bort och in igen med samma konto används samma kalendrar.

Efter ändringen gav samma 176 jobb en synk som skrev det saknade besöket och fann de övriga 237 rätt.

Felet från senaste synken visas under Inställningar. Har firman tagit bort appens åtkomst i Google står det "Kopplingen till Google har gått ut. Koppla igen."

**Kalenderns id är serverns.** `technicians.google_calendar_id` skrivs bara av funktionen och följer inte med i appens synk, så att en enhet med gamla data aldrig kan tömma det och ge teknikern en kalender till.

## 12. Gränssnittet

### Vyer

| Vy            | Läge       | Innehåll                                                                                                                |
| ------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------- |
| Nytt jobb     | Båda       | Jobbtyper som stora knappar, antal, kund och adress. Tiden räknas ut och adressen söks medan man fyller i (avsnitt 24). |
| Schema        | Enkel      | Dagväljare, inte planerade jobb med orsak, och en kolumn per tekniker med restid mellan stoppen                         |
| Min dag       | Båda       | Teknikerns dag: navigera, ring, sms "på väg", starta (på jobbets dag) och klart, moment, egenkontroll, foton            |
| Tavla         | Pro        | Tidslinje per tekniker med drag och släpp, nyckeltal, veckovy och beläggning med lediga tider (avsnitt 18)              |
| Karta         | Pro        | SVG-karta med dagens rutter längs vägen, numrerade stopp och länk till Google Maps                                      |
| Jobb          | Pro        | Lista med sök och filter (status, typ, tekniker, partner) och kalenderexport                                            |
| Inställningar | Pro        | Kontor och tekniker, inloggningar (administratören), jobbtyper, planering, support och data                             |
| Hjälp         | Enkel, Pro | Ring eller sms:a supporten, skicka ett ärende, se svaren. Fungerar offline.                                             |
| Morgonrapport | Plattform  | Dagens topp tre, nyckeltal, fel per dag i 14 dagar och alla firmor med status. Kopiera eller ladda ner som text.        |
| Planering     | Plattform  | Firmorna som köper planeringen, de som behöver en planerare mest överst. Planera öppnar firmans schema (avsnitt 19).    |
| Firmor        | Plattform  | Alla kundfirmor. Ett tryck öppnar firman: översikt med åtgärder, tekniker, jobb, ärenden och logg.                      |
| Ärenden       | Plattform  | Alla firmors hjälpärenden, öppna först, med kontext, status och svar                                                    |
| Felloggen     | Plattform  | Alla loggade händelser med filter på firma, kod och nivå                                                                |
| Inställningar | Plattform  | Supportens namn, nummer, e-post och öppettider                                                                          |

### Tillstånd

`useStore()` i `ui/store.ts` äger tillståndet. Vyerna får `store` och anropar:

- `update`, `patchJob` och `patchTech` för ändringar,
- `replan` för att planera om. Planeringen sker i en egen tråd och `store.planning` är sant så länge den pågår (avsnitt 7.7),
- `reset` för att ersätta allt.

`useStore()` ger också `loadError` när firmans data inte gick att hämta från servern första gången. Då visas ingen app alls, bara felet och "Försök igen". En tom firma i stället hade sparats och skickats upp när nätet kom tillbaka.

Har firman inga aktiva tekniker visas en ruta överst med "Lägg in tekniker" och "Fyll med exempeldata". Annars upptäcker man först när ett jobb inte planeras att något saknas.

Med 10–20 tekniker samlar Schema de som saknar jobb den dagen på en rad, Min dag har en lista i stället för en knapp per person, och teknikerkorten i inställningarna är ihopfällda.

Inställningar som bara gäller en person, som läge, flik och vald tekniker i Min dag, sparas i `localStorage`.

### Responsivitet och tillgänglighet

- Byggt för telefon först. Under 760 px ligger navigeringen i botten och tavlan skrollar i sidled. Från 760 px ligger flikarna överst.
- Tryckytor är minst 44 px.
- På pekskärm öppnar ett tryck på tavlan jobbet, så att tavlan går att skrolla. Flytten görs i jobbkortet.
- Ljust och mörkt läge styrs av färgvariabler i `styles.css`.
- Knappar och vyer har `aria`-etiketter. Ark stängs med Escape. Statusar har både text och färg.

## 13. Test och kvalitet

```bash
npm run check   # tsc --noEmit, eslint och vitest
```

**Enhetstester**, 117 stycken. `core/core.test.ts` (32) täcker:

- datum och helgdagar,
- tidsuppskattning,
- geokodning och gatunycklar,
- restider från vägnätet och trafikpåslag,
- planering:
  - behörigheter,
  - samma starttid för två tekniker,
  - tidsfönster,
  - flerdagarsjobb över helg,
  - helgdagar och frånvaro,
  - låsta och lovade jobb,
  - akut först,
  - ingen överlappning,
  - arbetsdagens gränser,
  - "inte före nu",
- missade jobb, inaktiva tekniker och påbörjade flerdagarsjobb,
- handflytt som krockar eller blir för lång,
- kalenderexport,
- prestanda.

`core/ops/ops.test.ts` (24) täcker:

- att kontrollerna hittar var och en av de tolv inlagda avvikelserna, med rätt allvarlighetsgrad,
- att firmor utan avvikelse inte får något kritiskt fynd,
- topp tre: kritiska först och högst en per firma,
- att varken rapporten, mejlet eller chattmeddelandet innehåller kundens namn, adress, telefon eller e-post,
- att servern får exakt samma rapport från databasens rader som appen får från sin egen data,
- behörigheter som går ut, både i kontrollen och i planeraren.
- dubbelbokningar som ett långt besök annars döljer, och rätt längd på överlappet,
- en behörighet som går ut mitt i ett flerdagarsjobb.

`core/scale.test.ts` (11) täcker att dagen börjar och slutar vid utgångspunkten, att jobbet går till den som har närmast från sin startpunkt, att den egna demofirman med 14 tekniker får in alla 176 jobb, att planeringen hinner, att demofirmorna har 10–20 tekniker, att nya jobb inte flyttar redan planerade, att ett akut jobb får plats första möjliga dag utan att knuffa mer än ett par andra, och att beläggningen räknas rätt.

`data/rows.test.ts` (3) täcker att en ändring som görs medan planeraren räknar finns kvar efter planen, och att utgångspunkten följer med till databasens rader och tillbaka.

`ui/planClient.test.ts` (1) täcker att planeringen görs i sidan när tråden inte går att starta.

`core/importFile.test.ts` (2) täcker att en säkerhetskopia från appen läses in, och att trasiga filer avvisas med en begriplig mening: fel format, okänd jobbtyp, tekniker som inte finns och dubbla jobb.

`data/telemetry.test.ts` (2) täcker att felloggen tvättas från kunduppgifter: hela rader från databasfel, e-post, telefonnummer och adresser i webbadresser.

`core/sync.test.ts` (14) täcker varje regel i tabellen i avsnitt 16, rollerna, väntande ändringar och att datan är oförändrad efter en tur som rader.

`core/address.test.ts` (3) täcker att en adress utan ort aldrig slås upp på nätet, och att svaret ger ort eller gata.

`core/offices.test.ts` (3) täcker att en tekniker börjar på sitt kontor, att ett borttaget kontor ger huvudkontoret, att en adress i fel del av landet förklaras som "för långt bort", och att ett stort jobb nära inte får den förklaringen.

`core/pin.test.ts` (4) täcker att en handflytt nekas till en lördag eller helgdag, till en tekniker som är ledig eller saknar behörighet, före arbetsdagen och till en dag som varit.

`core/validate.test.ts` (5) täcker kontrollerna i formulären: sista datum före tidigaste eller redan passerat, tidsfönster utanför arbetstiden, och egen tid på noll minuter eller med en extra nolla.

`core/roadLegs.test.ts` (4) täcker dagens sträckor i körordning hemifrån och hem, att andra dagar och avbokade jobb inte räknas, att Googles restid går före vägnätet och inte skrivs över av det, och att den räknas utan trafikpåslag.

`ui/trafficLegs.test.ts` (3) täcker att varje sträcka bara frågas om en gång, att sträckor som redan körts inte frågas om, och att appen slutar fråga för dagen när taket är nått.

`core/support.test.ts` (13) kör det första förslaget för varje rättbart fynd i demofirmorna och kontrollerar att fyndet försvinner, att bara de berörda jobben flyttas, att ångra återställer utan att skriva över senare ändringar, att inga kunduppgifter syns i ändringarna, och att tillgången gäller exakt den tid firman gett. Den kontrollerar också att en planerares nya jobb loggas med jobbnummer och går att ångra.

**Gränssnittstester** med Playwright gjordes på telefon (iPhone 13), iPad och dator:

- alla vyer,
- att spara ett jobb,
- drag och släpp på tavlan, både godkänt och nekat,
- tryck på pekskärm,
- mörkt läge,
- ingen horisontell skrollning,
- inga fel i konsolen,
- plattformsvyn: rapporten klar på cirka 1 sekund på alla tre skärmarna,
- hjälpknappen: ärendet kommer fram till plattformens inkorg,
- en åtgärd hos en firma: förhandsvisning, genomför, fyndet försvinner, ångra, fyndet är tillbaka,
- en firma utan tillgång: åtgärderna är avstängda,
- två flikar, den ena offline: båda ändringarna finns kvar efter synken,
- den driftsatta appen: startar utan nät, och "Ny version" fungerar,
- inloggningssidan mot den riktiga Supabase-instansen: fel lösenord ger "Fel e-post eller lösenord", ingen registrering finns,
- adressfältet mot Nominatim: Strängnäs, Eskilstuna, Katrineholm och Umeå hittas, en påhittad adress gör det inte, och utan ort görs ingen sökning,
- kontor: ett nytt kontor läggs till och en tekniker flyttas dit, och planen räknas om,
- formulären: egen tid 0, tidsfönster 18–20 och önskad tekniker utan behörighet,
- Min dag: en framtida dag har ingen startknapp, idag har det.

**Databas och server:**

- Alla fjorton migrationerna är körda två gånger mot Postgres 17 med stubbar för Supabases `auth`, `storage`, `pg_cron`, `pg_net` och Vault, med `npm run test:db` (106 kontroller, avsnitt 10, 11, 21 och 26). De är också körda mot den riktiga instansen.
- Alla fem serverfunktionerna är typkontrollerade i Deno.
- `morning-report` är körd i Deno 2.5 mot en låtsasdatabas med alla 25 demofirmor: den nekar fel nyckel, hoppar över fel timme, hämtar sida för sida, sparar rapporten och gav samma status och fynd som appen för alla 25. Den är också körd mot den riktiga instansen via `pg_net`: 0,2 sekunder, rapporten sparad.
- `google-calendar` svarar 503 "Google är inte uppsatt på servern än" utan klientnycklarna, och nekar anrop från databasen utan rätt nyckel.
- `invite-member` är prövad mot den riktiga instansen: utan nyckel 401, med bara den publika nyckeln "Logga in först", CORS bara för appens adress.

**Kodstil:** TypeScript i strict-läge. ESLint med `typescript-eslint` och `react-hooks`. Prettier med radbredd 110.

## 14. Drift

### Statisk hosting utan server

`npm run build` och lägg `dist/` på valfri statisk hosting, till exempel Cloudflare Pages, Netlify eller Vercel. Restider hämtas då från OSRM och adresser från Nominatim direkt från webbläsaren.

Säkerhetshuvudena ligger i `public/_headers`, som Netlify och Cloudflare Pages läser. Andra värdar behöver samma huvuden i sin egen konfiguration (avsnitt 21).

### Med Supabase

Så här sattes den riktiga instansen upp 7 december 2026. Allt gick att göra i webbläsaren, utan Supabase CLI.

1. **Projekt.** Skapa ett projekt i EU (instansen ligger i `eu-west-1`, Irland).
2. **Databasen.** Kör migrationerna i `supabase/migrations/` i ordning, i SQL-editorn eller med `supabase db push`. `…_grants.sql` får inte glömmas: nya Supabase-projekt ger inte längre inloggade rätt till tabeller som skapats med SQL, och utan den nekas alla.
3. **Inloggningen** (Authentication):
   - stäng av "Allow new users to sign up". Konton skapas bara genom inbjudan.
   - lösenord minst 12 tecken, samma gräns som appen.
   - Site URL och Redirect URLs: appens adress, till exempel `https://faltplan.pages.dev` och `https://faltplan.pages.dev/**`.
4. **Bygget.** Lägg adressen och den publika nyckeln i `.env.production.local` och bygg:
   ```
   VITE_SUPABASE_URL=https://<projekt>.supabase.co
   VITE_SUPABASE_ANON_KEY=<anon-nyckeln>
   ```
   `npm run build`. Lägg `build/pagesWorker.mjs` som `_worker.js` i `dist/` om appen ska ligga på Cloudflare Pages. Den sätter filtyp och säkerhetshuvuden på varje svar. Filer som laddas upp via webbläsaren får annars ibland ingen filtyp, och då visas koden som text.
5. **Serverfunktionerna.** `invite-member` behövs för att bjuda in personal. Hemligheter: `ALLOWED_ORIGINS` och `APP_URL`, båda appens adress. Läggs funktionerna upp i webbläsarens editor i stället för med CLI behöver innehållet i `_shared/security.ts` klistras in i varje funktion, eftersom editorn inte följer importer utanför funktionens mapp.
   ```bash
   supabase secrets set ALLOWED_ORIGINS=https://appens-adress APP_URL=https://appens-adress
   supabase functions deploy invite-member
   ```
6. **Google Kalender.** I Google Cloud: ett projekt, Google Calendar API påslaget, Google Auth Platform med appens namn, extern målgrupp, länk till `/integritet` och `/villkor` och domänen `faltplan.pages.dev`, och en OAuth-klient av typen webbapp med omdirigeringen `https://faltplan.pages.dev/google`. Publicera appen ("In production"), annars går kopplingen ut efter sju dagar. Kalendern kostar ingenting och kräver inget betalkort.
   ```bash
   supabase secrets set GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=...
   supabase functions deploy google-calendar --no-verify-jwt
   ```
   Utlösaren på `jobs` och nattens synk skapas av migrationen. Firmans administratör kopplar sedan firmans Google-konto i appen.
7. **Googles restider (valfritt).** Kräver ett betalkonto i Google Cloud, men provkontot drar aldrig pengar automatiskt. Slå på Routes API, skapa en API-nyckel begränsad till Routes API, och sätt ett budgetlarm. Utan nyckeln används OSRM, som i demon.
   ```bash
   supabase secrets set GOOGLE_MAPS_API_KEY=...
   supabase functions deploy road-legs
   ```
   `ROUTE_MONTH_LIMIT` (standard 4 000) och `ROUTE_DAILY_LIMIT` (standard 300) sätter taken. Månadstaket ska ligga under Googles gratiskvot på 5 000.
8. **Den första administratören.** Bjud in personen under Authentication → Users → Send invitation. Skapa sedan firman och gör personen till administratör, och till plattformsadmin om hen arbetar hos leverantören:
   ```sql
   with u as (select id from auth.users where email = 'namn@firma.se'),
        o as (insert into organizations (name) values ('Firmans namn') returning id)
   insert into memberships (org_id, user_id, role) select o.id, u.id, 'admin' from o, u;
   insert into platform_admins (user_id) select id from auth.users where email = 'namn@firma.se';
   ```
   Därefter bjuder administratören in resten under Inställningar → Inloggningar.
9. **Morgonrapporten.** Lägg upp `morning-report` (två filer: `index.ts` och `report.bundle.js`, som `npm run build:server` skapar) utan JWT-kontroll, och lägg adressen i Vault: `select vault.create_secret('https://<projekt>.supabase.co', 'project_url');`. Nyckeln `cron_secret` skapar migrationen själv, och funktionen frågar databasen om den stämmer, så ingen behöver se den. Rapporten sparas och syns i Plattform. För mejl: `RESEND_API_KEY`, `REPORT_EMAIL_TO` och `REPORT_EMAIL_FROM`. För Slack: `SLACK_WEBHOOK_URL`.
10. **Supportnumret:** logga in som plattformsadmin och fyll i Plattform, Inställningar. Första inloggningen ber om en kodapp (avsnitt 22).

### Driften idag

| Del                   | Läge                                                                                                                              |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Appen                 | https://faltplan.pages.dev (Cloudflare Pages)                                                                                     |
| Databas och inlogg    | Supabase-projektet `faltplan`, gratisplan, `eu-west-1` (Irland)                                                                   |
| Firmor                | "Fältplan demo", med en administratör som också är plattformsadmin och en tekniker (provkonto)                                    |
| Inloggning            | Bara genom inbjudan, lösenord minst 12 tecken, två steg för plattformsadmin                                                       |
| `invite-member`       | Uppe                                                                                                                              |
| `morning-report`      | Uppe och schemalagd kl 05:30. Sparar rapporten och mejlar den via Resend, provat 7 dec. Slack är inte inställt.                   |
| Restider              | OSRM för planeringen. Googles restid med trafik för dagens rutter, provat i drift 7 dec. Nyckeln fungerar bara för Routes API.    |
| Google Kalender       | Kopplad till firmans konto 7 dec. 14 kalendrar, 238 besök. Provat: enstaka ändring på sekunder, tolv på en gång via minut-synken. |
| Säkerhetskopior       | Varje natt kl 02:15, 30 dagar bakåt. Provat 7 dec: kopia, återställning och ångra.                                                |
| E-post för inloggning | Supabase inbyggda, med låg gräns per timme. I drift behövs egen SMTP.                                                             |

`npm run build` skapar också `sw.js`. Hostingen ska servera den från samma mapp som `index.html` och inte cacha den länge (`Cache-Control: no-cache`), annars dröjer nya versioner.

## 15. Plattformen och morgonrapporten

Fältplan körs av en leverantör för 20–30 kundfirmor eller fler. Varje firma har egna tekniker med olika behörigheter. Leverantören behöver veta om något är trasigt innan firman märker det. Därför finns ett tredje läge, **Plattform**, och en rapport som byggs varje morgon kl 05:30.

### 15.1 Flödet

```
Firmans app                         Supabase                              Plattformen
─────────────                       ────────                              ───────────
fel, synkfel, sparfel ──────────▶   app_events
varje planering (ms, utfall) ───▶   plan_runs
hämtade restider ───────────────▶   travel_legs
jobb, tekniker (som vanligt) ───▶   jobs, technicians ...
                                          │
                     pg_cron 05:30 ──▶ morning-report ──▶ daily_reports ──▶ mejl, Slack, vyn
```

Kontrollerna är samma kod i appen och på servern (`core/ops/`). Servern bygger den till en fil (`npm run build:server`), eftersom Deno inte läser appens importer utan filändelse.

### 15.2 Kontrollerna

Varje kontroll är en ren funktion som tar en firmas data och returnerar fynd. Ett fynd har allvarlighetsgrad, kategori, en stabil kod, en rubrik, en förklaring och en åtgärd.

| Område           | Kod                            | Grad                     | Vad den letar efter                                                                         |
| ---------------- | ------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------- |
| Schemat          | `schema_overlap`               | kritisk                  | Två besök för samma tekniker som överlappar, ur de sparade besöken                          |
|                  | `schema_unsynced`              | kritisk                  | Tvåmannajobb där teknikerna börjar olika tider                                              |
|                  | `schema_off_duty`              | kritisk                  | Besök på en ledig dag eller frånvarodag                                                     |
|                  | `schema_unqualified`           | kritisk                  | Besök hos en tekniker som saknar giltig behörighet just den dagen                           |
|                  | `schema_overtime`              | varning                  | Dagar som slutar efter arbetstiden                                                          |
|                  | `schema_window`                | varning                  | Besök som börjar efter kundens tidsfönster                                                  |
| Planeringen      | `plan_unplanned`               | kritisk / varning / info | Jobb som inte gick att planera, grupperade per orsak. Kritisk om akut, varning från 3 jobb. |
|                  | `plan_late`, `plan_missed`     | varning                  | Jobb efter sitt sista datum, och jobb som inte gjordes på sin dag                           |
|                  | `plan_travel`                  | varning                  | Mer än 35 % av dagen går till körning                                                       |
|                  | `plan_fully_booked` m.fl.      | info                     | Fullbokad eller låg beläggning de närmaste fem arbetsdagarna                                |
|                  | `plan_slow`                    | varning                  | Planeringen tar i snitt mer än 2 sekunder                                                   |
| Data             | `data_no_crew`                 | kritisk                  | Öppna jobb av en typ som ingen tekniker kan göra                                            |
|                  | `data_no_position`             | varning                  | Jobb utan position, som därför får en gissad restid                                         |
|                  | `data_tech_home`               | varning                  | Tekniker utan hemadress                                                                     |
| Tidsuppskattning | `estimate_<typ>`               | varning / info           | Jobbtypen tar i snitt mer än 15 % längre (eller kortare) än uppskattat                      |
| Egenkontroll     | `checklist_incomplete`         | varning                  | Under 90 % av veckans avslutade jobb har komplett egenkontroll                              |
| Behörigheter     | `cert_<tekniker>_<behörighet>` | kritisk / varning        | Behörighet som har gått ut, eller går ut inom 30 dagar                                      |
| Tekniska fel     | `error_<kod>`                  | kritisk / varning        | Tre gånger fler fel än snittet förra veckan och minst 5 är kritiskt. Minst 3 är en varning. |
| Användning       | `usage_inactive`               | varning                  | Ingen har använt appen på 7 dagar                                                           |

Alla gränsvärden står på ett ställe, `LIMITS` i `checks.ts`.

### 15.3 Rapporten

- **Status per firma:** röd om något är kritiskt, gul om något är en varning, annars grön.
- **Gör idag:** högst tre fynd. Kritiska går före varningar och sedan efter vikt. Högst ett per firma, så att en firma med många fel inte tar alla platser.
- **Fel per dag:** alla firmors fel de senaste 14 dagarna, för att se om en release gjorde det sämre.
- **Text:** `reportToMarkdown` för mejl och nedladdning, `reportToChat` för Slack.

Prestanda: 26 firmor tar cirka 40 ms i webbläsaren och 170 ms i Deno, inklusive inläsningen av raderna.

### 15.4 Integritet

- Rapporten pekar ut jobb med jobbnummer (`J-1016`) och tekniker med förnamn. Kundens namn, adress, telefon och e-post finns aldrig i rapporten. Ett test kontrollerar det för alla 25 demofirmor.
- Plattformens personal (`platform_admins`) kan läsa loggarna och rapporterna, men **inte** firmornas jobb, kunder eller tekniker. RLS släpper inte igenom det.
- Kunddata läses bara av `morning-report` med servicenyckeln, och lämnar aldrig funktionen.
- Loggar och planeringskörningar sparas i 90 dagar, rapporter i ett år. En rensning körs varje natt.

### 15.5 Tabeller, behörigheter och schema

| Tabell            | Innehåll                                         | Skriver                       | Läser                          |
| ----------------- | ------------------------------------------------ | ----------------------------- | ------------------------------ |
| `app_events`      | Fel och varningar: kod, meddelande, version      | Alla i firman, som sig själva | Firmans planerare, plattformen |
| `plan_runs`       | Planeringens tid och utfall                      | Alla i firman                 | Firmans planerare, plattformen |
| `travel_legs`     | Hämtade restider per sträcka                     | Alla i firman                 | Alla i firman                  |
| `daily_reports`   | En rapport per dag (jsonb) och utskickens utfall | Bara servern                  | Plattformen                    |
| `platform_admins` | Plattformens personal                            | Läggs in för hand             | Var och en ser sin egen rad    |

Skydd mot en trasig app: koden måste vara gemener och understreck, meddelandet högst 500 tecken, och en firma kan skriva högst 120 rader per minut till varje loggtabell.

**Schemaläggning.** `pg_cron` räknar i UTC och Sverige har sommartid. Jobbet körs därför 03:30 och 04:30 UTC, och funktionen hoppar över den körning som inte landar på kl 05 i Stockholm. Har rapporten redan skickats samma dag görs ingenting. Går något fel försöker funktionen säga till i samma kanaler.

**Driftsättning:**

```bash
supabase db push                                  # alla migrationerna
npm run build:server                              # bygger report.bundle.js
supabase secrets set RESEND_API_KEY=... \
  REPORT_EMAIL_TO=drift@leverantor.se REPORT_EMAIL_FROM=rapport@leverantor.se SLACK_WEBHOOK_URL=...
supabase functions deploy morning-report --no-verify-jwt
```

Mejl och Slack är valfria. Utan dem sparas rapporten och syns i Plattform.

Och en gång i SQL-editorn:

```sql
select vault.create_secret('https://<projekt>.supabase.co', 'project_url');
insert into platform_admins (user_id) values ('<användarens id>');
```

Nyckeln som `pg_cron` skickar, `cron_secret`, skapar migrationen `…_report_secret.sql` själv med slumpade tecken i Vault. Funktionen frågar databasen om nyckeln stämmer (`check_cron_secret`, bara servicenyckeln får fråga). Ingen människa behöver alltså se eller kopiera den. `CRON_SECRET` som hemlighet hos funktionen fungerar fortfarande, och går då före.

Prova först med `{"dryRun": true}`, som svarar med rapporten utan att spara eller skicka.

**Testat:** migrationerna mot Postgres 17. Behörighetstesterna visade att:

- en firma inte kan logga för en annan firma, eller i någon annans namn,
- tekniker kan logga men inte läsa loggen,
- plattformen läser alla firmors loggar men ser 0 jobb och 0 tekniker,
- bara servern kan skriva rapporter, och bara plattformen kan läsa dem,
- spärren stoppar en app som skriver i en loop,
- vanliga användare kan inte köra rensningen eller anropa morgonrapporten.

**Provat i drift 7 dec:** `pg_cron` och `pg_net` mot det riktiga projektet, och mejlet via Resend (levererat). **Inte provat:** Slack, eftersom ingen webhook är uppsatt.

### 15.6 I demon

Plattform-läget visar 25 påhittade firmor plus den egna firman, som har riktig data och felloggen från webbläsaren. Varje firma har 10–20 tekniker. Var tredje är större, har ett lager som utgångspunkt och tar jobb i hemorten och de två närmaste orterna. Firmans sida visar var den arbetar och hur många som utgår från lagret. Firmorna har ungefär två veckors jobb inbokade och planerar 14 dagar fram, så de flesta är 55–80 % bokade de närmaste fem dagarna. Var tredje köper planeringen som tjänst (avsnitt 19). Firmorna skapas med ett slumpfrö per datum, så de är desamma hela dagen. Tolv av dem har en inlagd avvikelse, till exempel ett utgånget elcertifikat, en importerad dubbelbokning, en kalendersynk som har slutat fungera eller för lite jobb för teknikerna.

I drift läser vyn den senaste raden i `daily_reports` och felloggen ur `app_events`, och hämtar en firmas data först när supporten öppnar den och firman har gett tillgång. Den vägen är skriven men inte provad mot ett riktigt projekt.

## 16. Offline och synk

Teknikerna står i källare, på tak och ute på landet. Appen ska fungera där, och det som görs utan nät ska komma fram av sig självt när nätet är tillbaka. Det gäller både teknikernas telefoner och plattformens vy.

### 16.1 Två sorters data, två vägar

| Data                                                 | Väg                     | Fil                |
| ---------------------------------------------------- | ----------------------- | ------------------ |
| Firmans data: inställningar, tekniker, typer, jobb   | Synk med sammanslagning | `data/syncRepo.ts` |
| Sådant som bara skapas: hjälpärenden, fel, körningar | Kö som töms i ordning   | `data/outbox.ts`   |

Firmans data kan ändras av flera samtidigt och måste slås ihop. Ärenden och loggar ändras aldrig efter att de skapats. De läggs bara i en kö och skickas i den ordning de skapades. Ärenden får ett id i appen, så ett ärende som skickas två gånger blir ändå bara ett.

### 16.2 Så fungerar synken

1. Allt sparas först på enheten. Appen väntar aldrig på servern.
2. Enheten minns hur varje fält såg ut senast den var i synk (basen). Basen sparas som korta fingeravtryck, inte som en kopia av datan.
3. När nätet finns hämtas serverns version och tre versioner jämförs fält för fält:

| Enheten har ändrat | Servern har ändrat | Resultat                                     |
| ------------------ | ------------------ | -------------------------------------------- |
| Ja                 | Nej                | Enhetens värde skickas                       |
| Nej                | Ja                 | Serverns värde tas in                        |
| Ja                 | Ja                 | En fast regel avgör, och användaren får veta |

4. Synken körs när något sparas, när nätet kommer tillbaka, när appen visas igen, när någon annan ändrat (Supabase Realtime) och en gång i minuten. Misslyckas den försöker den igen efter 5, 15, 30, 60 och 120 sekunder.

Reglerna när båda har ändrat (`core/sync.ts`, ren kod med 14 tester):

| Fält                         | Regel                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------- |
| Egenkontroll                 | En ruta som någon har kryssat i förblir ikryssad                                    |
| Logg, foton                  | Båda sidornas rader och foton behålls                                               |
| Moment                       | Planerarens antal, och teknikerns avbockning                                        |
| Status                       | Längst kommen gäller. Utfört arbete gäller även om jobbet avbokades, med en varning |
| Start och slut               | Tidigaste start, senaste slut                                                       |
| Jobbnummer                   | Två nya jobb med samma nummer: enhetens får nästa lediga                            |
| Allt annat (tid, tekniker …) | Serverns värde gäller, med en varning                                               |

Inställningarna är ett fält per inställning, så två personer som ändrar olika inställningar offline krockar inte.

**Roller.** En tekniker får bara ändra sina jobbs status, egenkontroll, moment, foton, anteckning och tider (samma lista som databasfunktionen `tech_update_job`). Har teknikerns telefon räknat fram en egen plan räknas den som en gammal kopia och skrivs över av planerarens, utan varning. Ett jobb som en tekniker skapat offline skickas inte, och teknikern får veta varför.

**Medan synken pågår.** Gör användaren en ändring medan synken pågår läggs den ovanpå det synken tog in (`SyncRepo.rebase`), med samma regler. Inget skrivs över.

### 16.3 Det användaren ser

- En punkt i menyraden: grön (online), blå (synkar), gul (offline), röd (ingen kontakt). Ett tryck visar senaste synk, vad som väntar och en knapp för att synka nu.
- En rad överst när något är värt att veta: "Du är offline. 2 ändringar och 1 hjälpärende sparas på enheten och skickas när nätet är tillbaka", "Får inte kontakt med servern", "Skickar 3 ändringar …", eller "2 ändringar krockade" med en lista över vad som hände.
- Plattformens åtgärder kräver nät. Supporten ändrar aldrig i en firmas data utifrån en gammal kopia.

### 16.4 Appen startar utan nät

Den driftsatta appen har en service worker (`build/serviceWorker.ts` skapar `sw.js` vid bygget med listan över appens filer). Sidan hämtas från nätet först och från telefonen om nätet saknas. Filerna har versionsnummer i namnet och hämtas från telefonen direkt. När en ny version finns visar appen "Ny version av appen. Uppdatera" och byter först när användaren trycker. Den byter aldrig under fötterna på någon som håller på.

Demon är en enda fil och har ingen service worker.

Med Supabase behöver appen firmans data från servern första gången den öppnas på en enhet. Saknas nätet då visar den "Kunde inte hämta firmans data" i stället för en tom firma. Därefter startar den från enhetens kopia även utan nät.

### 16.5 I demon

Demon har en låtsasserver i webbläsarens gemensamma lagring, och varje flik har sin egen kopia. Två flikar beter sig därför som två telefoner. Under nätpunkten går det att låtsas att nätet är borta i en flik. Testat med Playwright: flik B går offline och ändrar kontaktpersonens telefon, flik A ändrar namnet, B kommer tillbaka, och båda flikarna visar båda ändringarna.

## 17. Support för leverantören

Leverantören ska kunna se allt hos en kundfirma och rätta det som är fel, och teknikerna ska kunna få hjälp direkt från appen. Allt utan AI.

### 17.1 Hjälpknappen

Finns i menyraden i Enkel och Pro, och som "Hjälp med jobbet" på varje jobb i Min dag. Den ger:

- **Ring** och **Skicka sms** till supportnumret. Numret sparas på telefonen och fungerar utan nät.
- **Skicka ärende:** kategori, jobb (förvalt om man kom från ett jobb), beskrivning och namn. Appversion, nätstatus, antal väntande ändringar och de senaste felkoderna skickas med. Inga kunduppgifter.
- **Senaste ärendena** med status och supportens svar.

Ärendet går via kön och skickas när nätet finns.

### 17.2 Firmans val av tillgång

Under Inställningar, Support, väljer firman när supporten får se och rätta planeringen:

| Val                     | Betydelse                                                      |
| ----------------------- | -------------------------------------------------------------- |
| Bara när vi slår på det | Ingen tillgång, utom när firman själv ger 24 timmar            |
| Vid ärende (standard)   | 24 timmars tillgång när någon i firman skickar ett hjälpärende |
| Alltid                  | Supporten har alltid tillgång                                  |

Firman ser när tillgången gäller till och kan stänga av den direkt. Supporten kan aldrig ge sig själv tillgång och kan inte ändra firmans val. Det kontrolleras av databasen, inte av appen.

### 17.3 Supportens åtgärder

Varje åtgärd är en ren funktion i `core/support.ts`: firmans data in, ny data ut. Det ger tre saker gratis: supporten ser exakt vad som ändras innan något sparas, allt går att ångra, och allt går att testa.

| Åtgärd                                  | När                                                        | Vad den ändrar                                       |
| --------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------- |
| Flytta jobben till någon som kan        | Dubbelbokning, jobb utan behörighet, tekniker som är ledig | Bara de jobben, resten ligger kvar                   |
| Lås upp jobbet och planera om           | Ett låst jobb som ligger fel                               | Bara det jobbet                                      |
| Förläng behörighet                      | Certifikatet är förnyat                                    | Teknikerns slutdatum                                 |
| Markera frånvaro och planera om         | En tekniker är sjuk                                        | Teknikerns jobb den dagen, även lovade               |
| Rätta adressen                          | Jobb utan position                                         | Adressen. Tiden hos kunden ligger kvar               |
| Justera standardtiden efter verklig tid | Tidsuppskattningen slår fel                                | Jobbtypen och öppna jobb av typen, sedan omplanering |
| Planera längre fram                     | Jobb får inte plats                                        | Planeringsperioden, och bara jobben utan tid         |
| Planera om firman                       | Övertid, tidsfönster, tvåmannajobb                         | Hela planen, som när planeraren trycker på knappen   |

**Så lite som möjligt.** De flesta åtgärder flyttar bara de jobb som fyndet gäller (`placeOnly`). Resten av firmans jobb låses tillfälligt medan planeraren körs. En upplåsning ska inte ge tjugo andra kunder nya tider.

**Förslag per fynd.** Varje fynd i morgonrapporten pekar ut jobb, tekniker, behörighet eller jobbtyp med id (`Finding.subject`). `suggestFor` gör om det till färdiga åtgärder med uppgifterna ifyllda. Supporten trycker, ser ändringarna och trycker Genomför.

**Ångra.** Varje åtgärd sparar före och efter för det som ändrades. Ångra återställer bara det som inte har ändrats efteråt, och säger vad som lämnades.

**Meddelanden.** För det som inte går att rätta i planeringen, till exempel en kalender som ska kopplas om, skickar supporten ett meddelande som visas överst i firmans app tills någon trycker Uppfattat.

### 17.4 Vad supporten ser

Plattform-läget har fem flikar: Morgonrapport, Firmor, Ärenden, Felloggen och Inställningar (supportnumret). En firma öppnas med:

- **Översikt:** kontaktperson med ring-knapp, tillgång, fynd med åtgärder, meddelande till firman och nyckeltal.
- **Tekniker:** behörigheter med slutdatum (röd om utgången, gul inom 30 dagar), arbetstider och frånvaro.
- **Jobb:** de närmaste fem arbetsdagarna med jobbnummer, typ, tid, tekniker och ort, och jobb som inte får plats med orsak.
- **Ärenden** och **Logg** med ångra.

Supportens vy visar inte kundernas namn eller telefonnummer. Med tillgång kan supporten tekniskt läsa hela jobbraden i databasen, eftersom åtgärderna behöver adressen. Vill man stänga det helt går det med en vy utan kundkolumnerna (se avsnitt 20).

### 17.5 Databasen

Migrationen `20261206000000_support.sql`:

| Tabell              | Innehåll                                         | Skriver                                              | Läser                                    |
| ------------------- | ------------------------------------------------ | ---------------------------------------------------- | ---------------------------------------- |
| `platform_settings` | Supportnummer, e-post, öppettider                | Plattformen                                          | Alla inloggade                           |
| `support_grants`    | Tillgång med start och slut, högst en vecka      | Firmans admin och planerare, och triggern vid ärende | Firman, plattformen                      |
| `support_tickets`   | Hjälpärenden med kontext                         | Alla i firman (högst 30 per timme)                   | Firman, plattformen                      |
| `support_actions`   | Supportens åtgärder i klartext, före och efter   | Supporten med tillgång                               | Firmans admin och planerare, plattformen |
| `support_notices`   | Meddelanden till firman                          | Plattformen                                          | Firman, plattformen                      |
| `support_audit`     | Varje rad supporten ändrar, skriven av databasen | Bara triggern                                        | Firmans admin och planerare, plattformen |

`has_support_access(org)` är sann när användaren är plattformsadmin och firman har valt "alltid" eller har en tillgång som gäller just nu. Nya policyer ger då tillgång till firmans tekniker, jobbtyper, jobb och inställningar. En trigger stoppar supporten från att ändra firmans val av tillgång.

Testat mot Postgres 17:

- plattformen ser firmornas namn men inga jobb innan ett ärende,
- ett ärende ger 24 timmars tillgång hos en firma som valt "vid ärende", men inte hos en som valt "av",
- en firma som valt "alltid" är öppen utan ärende,
- plattformen kan inte ge sig själv tillgång,
- samma ärende två gånger blir ett (id:t från appen),
- en firma kan inte skicka ärenden åt en annan,
- plattformen kan inte ändra firmans val av tillgång, men andra inställningar,
- revisionsloggen fylls av databasen och kan inte raderas av firman,
- teknikern ser inte supportens logg,
- när firman stänger av tillgången ser plattformen inga jobb längre,
- spärren stoppar ärende nummer 31 inom en timme, och en tillgång längre än en vecka nekas.

## 18. Beläggning och lediga tider

Målet är att varje tekniker har jobb att göra. Fliken Beläggning på tavlan visar det, och morgonrapporten larmar när någon står still.

`capacityReport(state, from)` i `core/capacity.ts` räknar för de närmaste tio arbetsdagarna:

- **Per tekniker och dag:** arbetstid minus lunch, tid på jobb, körning och det som blir över.
- **Lediga tider** de första fem dagarna, minst 90 minuter. För varje lucka: vilka jobbtyper teknikern får göra ensam och som ryms, och vilka jobb längre fram som ryms. De senare har ett tidigaste datum som kunden har valt, så kunden kanske kan ta en tidigare tid.
- **Tekniker utan jobb** nästa arbetsdag och **jobb som väntar** på en plats.

Vyn visar en tabell med tekniker mot dagar, färgad efter hur full dagen är, och luckorna dag för dag. En dag i tabellen öppnar den dagen på tavlan.

Ledig tid längre fram är normalt. Planeraren lägger jobben så tidigt det går, så andra veckan är alltid tunnare än den första. I demon är den egna firman 78 % bokad de första dagarna och cirka 45 % andra veckan. Arbetstid på plats över 80 % är ovanligt, eftersom körningen tar resten.

Kontrollen `plan_idle` i morgonrapporten pekar ut tekniker som jobbar nästa arbetsdag men saknar jobb, och hur många jobb längre fram de har behörighet för. Tre eller fler ger en varning. Ofta beror det på behörigheter: i demon har Johan bara sol, tak och batteri, och när de jobben är slut står han still. Det syns direkt i tabellen.

## 19. Planering som tjänst

Leverantören kan sälja två saker: programmet, där firman planerar själv, och planeringen, där deras egna planerare lägger schemat åt firman. Firman väljer under Inställningar → Support (`settings.service`: `program` eller `planering`). Väljer firman planeringen får planerarna alltid tillgång.

**Fliken Planering** i Plattform är planerarnas arbetslista: firmorna som köper planeringen, med det som behöver göras överst. Ordningen bygger på jobb som väntar på plats (tyngst, kunden väntar), tekniker utan jobb nästa dag, nya jobb senaste dygnet och låg beläggning (`planningQueue`).

**Planera** öppnar firmans schema i en arbetsyta (`PlanDesk`) med samma tavla, beläggning, jobblista och jobbformulär som firman själv har. En planerare kan ta en bokning i telefon och lägga in den direkt.

Arbetsytan får en egen `Store` (`useOrgStore`), så att vyerna inte behöver veta vem som planerar. Skillnaden ligger i hur en ändring sparas:

1. Ändringen planeras i planeringstråden.
2. `platform.edit` kontrollerar nät och tillgång, sparar och loggar ändringen som en åtgärd (`plan_edit`) med en ögonblicksbild.
3. Firman ser ändringen i sin logg och kan ångra den, med samma regler som för supportens åtgärder: det som någon har ändrat efteråt lämnas orört.

Ändringarna körs en i taget och utgår från det som senast sparades, så att två snabba ändringar inte skriver över varandra.

**Integritet.** Planerarna ser kundens namn, adress och telefon, eftersom de behövs för att boka. Det kräver ett personuppgiftsbiträdesavtal (GDPR artikel 28), och appen säger det när firman väljer planeringen. Supporten för firmor som planerar själva ser fortfarande bara det som behövs för att rätta planeringen.

I demon köper var tredje firma planeringen.

## 20. Begränsningar och nästa steg

| Område                       | Läge idag                                                                                                 | Nästa steg                                                                                               |
| ---------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Inloggning                   | Inbjudan, lösenord, inloggningslänk, två steg för plattformsadmin                                         | Två steg som val för alla, och att en person kan tillhöra flera firmor och välja vilken                  |
| E-post för inloggning        | Supabase inbyggda, med låg gräns per timme                                                                | Egen SMTP, till exempel Resend, med svenska mejltexter                                                   |
| Planeringens tid             | 0,1–0,3 s för de flesta firmor, 0,8 s för den tyngsta, i egen tråd                                        | Planera bara om de dagar som påverkas, i stället för hela perioden vid varje ändring.                    |
| Fylla luckor                 | Appen visar luckorna och vilka kunder som kan få en tidigare tid                                          | Sms till de kunderna med en länk där de själva väljer den tidigare tiden                                 |
| Planerarnas loggning         | En rad per ändring i firmans logg                                                                         | Visa vilken planerare som gjorde vad, nu när inloggningen finns                                          |
| Offline med Supabase         | Synken körs mot riktig Supabase. En tekniker har provat på riktig telefon. Offline provat mot demoservern | Provkör utan nät med två telefoner. Byt till IndexedDB om firmorna har många foton.                      |
| Adressökning                 | Nominatim direkt från webbläsaren, en sökning per adress                                                  | En egen serverfunktion med cache, eftersom Nominatim bara tillåter ett anrop i sekunden                  |
| Kontor                       | Flera kontor per firma, ett per tekniker                                                                  | Kontor med egna öppettider och egna jobbtyper                                                            |
| Supportens läsrätt           | Med tillgång kan supporten läsa hela jobbraden                                                            | En vy utan kundens namn och telefon för supporten                                                        |
| Publika OSRM och Nominatim   | För låg trafik                                                                                            | Egen OSRM-server. Google används bara för dagens rutter, inom gratiskvoten.                              |
| Googles restider             | Bara planerarens enhet frågar, och tiderna sparas på den enheten                                          | Spara dem i `travel_legs`, så att alla planerare i firman använder samma tider                           |
| Google Kalender              | En kalender per tekniker i firmans konto                                                                  | Dela varje teknikers kalender med teknikerns egen e-post, så att den syns i hens telefon                 |
| Google-appens verifiering    | Overifierad: Google visar en varning vid kopplingen, högst 100 konton                                     | Googles granskning av appen, när fler firmor ska koppla                                                  |
| Säkerhetskopior              | Kopior i samma databas, 30 dagar                                                                          | En kopia utanför Supabase också, till exempel en export varje vecka till lagring hos en annan leverantör |
| Sms till kund                | Teknikern skickar från sin telefon                                                                        | Automatiskt sms vid bokning och "på väg" via en sms-tjänst                                               |
| Signatur och fakturaunderlag | Saknas                                                                                                    | Signatur på skärmen och export av tid och material                                                       |
| Plattformsvyn i drift        | Inloggning och behörighet klara, inte provad med flera firmor                                             | Provkör med två testfirmor                                                                               |
| Morgonrapportens utskick     | Mejl via Resend fungerar i drift. Slack saknar webhook                                                    | En Slack-webhook om leverantören vill ha rapporten där                                                   |
| Larm under dagen             | Bara en rapport per morgon                                                                                | Samma kontroller var 15:e minut, men bara för kritiska fynd                                              |

## 21. Säkerhet

Säkerhetsgenomgången gjordes 7 december 2026. Den gick igenom databasen, serverfunktionerna, appen i webbläsaren och beroendena. Allt som stod på listan nedan som "rättat" är testat.

### Vad som skyddar vad

| Hot                                               | Skydd                                                                                                                                       | Testat med                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| En firma ser en annan firmas data                 | Radregler (RLS) på varje tabell, bundna till medlemskap                                                                                     | `npm run test:db`                    |
| Leverantören går in utan lov                      | Tillgång bara när firman har sagt ja, tidsbegränsad, firman kan stänga av. Revisionslogg som firman inte kan radera                         | `npm run test:db`                    |
| En tekniker ändrar mer än sitt eget jobb          | `tech_update_job`: bara egna jobb, bara starta och avsluta, loggen går bara att lägga till i                                                | `npm run test:db`                    |
| Någon utan konto anropar databasen                | Funktionerna appen anropar kräver inloggning. Den anonyma rollen har inga tabellrättigheter alls                                            | `npm run test:db`, curl mot driften  |
| Vem som helst skapar ett konto                    | Registreringen är avstängd. Konton skapas bara genom inbjudan, med servicenyckeln i `invite-member`                                         | Supabase svarar "signup_disabled"    |
| Ett läckt lösenord till leverantörens personal    | Plattformens rättigheter kräver inloggning i två steg (aal2), och kravet ligger i databasen                                                 | `npm run test:db`                    |
| En firma låser ute sig själv                      | Databasen vägrar ta bort den sista administratören. Appen låter ingen ta bort sig själv eller ändra sin egen roll                           | `npm run test:db`                    |
| Någon skickar falska jobb till kalendersynken     | Hemlig nyckel krävs, och jobbet läses alltid om från databasen                                                                              | Deno, anrop med och utan nyckel      |
| Någon använder restidsfunktionen på vår bekostnad | Inloggning, rätt till firman, punkter i Sverige, 50 × 50 per anrop, tak per firma och dag                                                   | Deno och `npm run test:db`           |
| Inskjuten kod i webbläsaren (XSS)                 | React skriver all text som text. Säkerhetspolicyn (CSP) tillåter bara appens egen kod och fyra adresser                                     | Playwright med policyn påslagen      |
| Appen bäddas in på en falsk sajt                  | `frame-ancestors 'none'` och `X-Frame-Options: DENY`                                                                                        | Huvudena i `public/_headers`         |
| Kunduppgifter hamnar i felloggen                  | Felmeddelanden tvättas från rader, e-post, telefonnummer och adresser innan de sparas                                                       | `telemetry.test.ts`                  |
| En trasig eller elak säkerhetskopia läses in      | Filen kontrolleras fält för fält och avvisas med en begriplig mening                                                                        | `importFile.test.ts`                 |
| Användarens IP skickas till Google                | Typsnitten ligger i appen i stället för på Google Fonts                                                                                     | Playwright, typsnittet laddat lokalt |
| Sårbara beroenden                                 | Versionerna låsta i `package-lock.json`, `npm audit` utan anmärkningar. Uppgraderingar väljs bland versioner som varit ute minst två veckor | `npm audit`                          |

### Rättat i genomgången

1. **Kalendersynken saknade skydd.** Vem som helst med appens publika nyckel kunde skicka ett påhittat jobb och få det skrivet i teknikernas Google-kalendrar, eller radera deras händelser. Nu krävs en hemlig nyckel, och jobbet läses från databasen.
2. **Restidsfunktionen gick att använda av vem som helst** med den publika nyckeln, upp till 10 000 sträckor per anrop. Google tar betalt per sträcka. Nu krävs inloggning och rätt till firman, och det finns ett tak per dag.
3. **En tekniker kunde avboka jobb och skriva över loggen** via `tech_update_job`. Nu kan teknikern bara starta och avsluta, och bara lägga till i loggen.
4. **Den anonyma rollen kunde köra funktionerna** `create_organization` och `tech_update_job`. De nekade, men bara inne i funktionen. Nu får den inte köra dem alls.
5. **Ett jobb som öppnades igen behöll sin sluttid** i databasen. Rättat i samma funktion.
6. **Felloggen kunde innehålla kunduppgifter.** Ett databasfel innehåller ofta hela raden. Felloggen syns för supporten i alla firmor. Nu tvättas meddelandena.
7. **Beroenden med kända sårbarheter:** Vite, Vitest och Supabase-klienten. Uppgraderade, `npm audit` visar 0. Sårbarheterna fanns i utvecklingsverktygen och i inloggningsklienten, inte i det som byggs till användarna.
8. **Felmeddelanden från Google** skickades vidare till webbläsaren. Nu stannar de i serverns logg.
9. **Säkerhetspolicy och säkerhetshuvuden saknades.** Nu finns de i `public/_headers`.
10. **Inloggningen saknades.** Nu finns en inloggningssida utan registrering. Konton skapas bara genom inbjudan, och utloggning tömmer allt appen har sparat på enheten. En tekniker ser bara sin egen dag. Bara administratören ser och hanterar inloggningarna.
11. **En firma kunde bli utan administratör.** Nu stoppar databasen det. Den stoppar också en tekniker som kopplas till en tekniker i en annan firma.
12. **Servern nekades sina egna funktioner.** När funktionerna stängdes för alla andra stängdes de också för servicenyckeln: taket för Google-restider, kontrollen av befintliga konton vid inbjudan och morgonrapportens nyckel. Upptäckt vid första provkörningen av morgonrapporten. Rättat, och `test:db` kontrollerar det nu.
13. **Exempeldata fastnade i synken.** Ett nytt jobb kunde få samma jobbnummer som ett som skulle tas bort, och då nekade databasen hela ändringen. Nu tas borttagna jobb bort först. Appen visar också serverns felmeddelande i stället för "får inte kontakt" när servern faktiskt svarade.
14. **En adress utan ort hamnade var som helst i Sverige.** "Svanvägen 12" blev Torvalla vid Östersund, och planeraren sa bara "får inte plats". Nu söker appen inte utan ort eller postnummer, visar alltid orten den hittade, varnar för adresser långt från firman, och planeraren säger att adressen ligger för långt bort.
15. **Appen kunde läsa fel persons roll.** Den tog den första raden bland firmans medlemmar i stället för den inloggades egen. En administratör kunde då få en teknikers roll. Rättat.
16. **Tvåstegsinloggning för leverantörens personal.** Ett lösenord räcker inte längre för att se alla firmor. Databasen ger plattformens rättigheter bara när sessionen är verifierad med en kod från en kodapp (aal2). Första gången kopplar appen kontot till kodappen med en QR-kod.
17. **Inloggade nekades allt i en ny Supabase-instans.** Nya projekt ger inte längre tabellrättigheter automatiskt. Det upptäcktes när den riktiga instansen sattes upp. Rättat med en egen migration, som också tar bort alla rättigheter för den anonyma rollen.

### Kvar att göra

Det här kräver ett beslut, en betald plan eller en nyckel, och är inte gjort:

1. **Skydd mot läckta lösenord** finns bara i Supabase Pro. På gratisplanen gäller minst 12 tecken.
2. **Adressökningen** går direkt från webbläsaren till Nominatim (OpenStreetMap). Adressen skickas, inte kundens namn. I drift bör den gå via en egen serverfunktion, både för integriteten och för att Nominatim bara tillåter ett anrop per sekund.
3. **Personuppgiftsbiträdesavtal** med varje firma, och med Supabase, Cloudflare och Google som underbiträden.
4. **Säkerhetskopior:** Point-in-time Recovery kräver Supabase Pro.
5. **Google-restider och kalendersynk** kräver ett Google Cloud-konto. Restider kräver dessutom ett betalkort hos Google. Sätt då också en dagskvot för Routes API, som en sista spärr om taket i databasen skulle sluta fungera.
6. **Egen e-post för inbjudningar och morgonrapporten.** Supabase inbyggda e-post är till för test och skickar bara ett fåtal mejl i timmen. I drift behövs en egen SMTP, till exempel Resend.

### Testa själv

```bash
npm audit                                   # beroenden
npm run check                               # 128 tester, bland annat felloggen, säkerhetskopian och formulären
PGHOST=/tmp PGPORT=5432 npm run test:db     # databasens behörigheter mot en tom lokal Postgres
```

`test:db` kör alla migrationer och prövar ett sjuttiotal saker som varje roll får eller inte får göra. Resultatet jämförs rad för rad med `supabase/tests/rls.expected.txt`. Skriptet tömmer schemat `public`, så kör det aldrig mot en riktig databas.

## 22. Inloggning, roller och inbjudan

Inloggningen finns bara när appen är kopplad till Supabase (`hosted` i `data/auth.ts`). Demon har ingen.

### Flödet

`AuthGate` (`ui/auth/AuthGate.tsx`) står framför hela appen och visar en av de här skärmarna:

| Skärm               | När                                                                              |
| ------------------- | -------------------------------------------------------------------------------- |
| Logga in            | Ingen är inloggad. Lösenord, eller en inloggningslänk till befintliga konton.    |
| Välj ett lösenord   | Efter länken i ett inbjudningsmejl, eller efter "Glömt lösenordet?"              |
| Slå på två steg     | Leverantörens personal utan kodapp. QR-kod och en nyckel att skriva in för hand. |
| Koden från kodappen | Den som har två steg påslaget, vid varje inloggning                              |
| Inte kopplad        | Kontot finns men hör inte till någon firma                                       |
| Fel                 | Något gick inte, med "Försök igen" och "Logga ut"                                |

Det finns ingen registrering. Svaren på "skicka länk" och "glömt lösenordet" säger aldrig om adressen har ett konto, så att ingen kan ta reda på vilka som finns.

### Roller

Rollen läses av `loadAccess` och styr vad appen visar. Databasen bestämmer ändå vad som får göras.

| Roll          | Ser                                                                                           |
| ------------- | --------------------------------------------------------------------------------------------- |
| Tekniker      | Bara Min dag, och bara sin egen dag. Ett konto utan koppling till en tekniker får ett besked. |
| Planerare     | Enkel och Pro. Kan ändra hela planen.                                                         |
| Administratör | Som planeraren, plus Inloggningar, och att ersätta eller tömma firmans data                   |
| Plattform     | Leverantörens personal. Läget Plattform, efter inloggning i två steg.                         |

### Inbjudan

Administratören bjuder in under Inställningar → Inloggningar (`MemberSettings`). En tekniker kopplas till rätt person i personallistan. `invite-member` kontrollerar att anroparen är administratör i firman, skapar kontot med `inviteUserByEmail` och lägger in medlemskapet. Har personen redan ett konto läggs bara medlemskapet till. Databasen stoppar en koppling till en tekniker i en annan firma.

Listan visar e-post, roll och senaste inloggning (`org_members`, bara för administratören). Rollen ändras i listan och en person tas bort med två tryck. Den inloggade kan inte ändra sin egen roll eller ta bort sig själv.

### Två steg

Leverantörens personal ser alla firmors loggar och kan gå in i en firma som har gett tillgång. Ett lösenord ska inte räcka för det. `is_platform_admin()` svarar därför ja bara när sessionen är verifierad med två steg (`aal2` i Supabase Auth). Med bara lösenord är personen en vanlig användare, och databasen ger inte plattformens rättigheter. Appen läser tabellen `platform_admins` direkt för att veta att den ska be om koden.

Tvåstegsinloggningen använder TOTP, som fungerar med Google Authenticator, Microsoft Authenticator, 1Password och liknande. Den finns på Supabase gratisplan. Tappar någon telefonen tar leverantören bort faktorn i Supabase, och personen kopplar en ny.

### Utloggning

`signOut` loggar ut på den här enheten och tömmer allt appen har sparat: jobben med kunduppgifter, kön och inloggningen. Finns ändringar som inte har skickats frågar appen först, eftersom de annars försvinner.

## 23. Flera kontor

En firma kan ha ett huvudkontor (`settings.base`) och fler kontor (`settings.offices`), till exempel Strängnäs, Eskilstuna och Södertälje. Varje tekniker börjar dagen hemma eller på ett av kontoren (`fromBase` och `officeId`). Kontoren läggs in under Inställningar → Tekniker → Kontor och lager. Ett kontor som töms tas bort, och dess tekniker utgår då från huvudkontoret.

Planeraren har ingen särskild regel för "närmaste kontor först". Den räknar körtid och väntan i samma enhet (avsnitt 7.3) och tar det som kostar minst. Ett akut jobb kostar 400 minuters körning per dag det skjuts upp, ett normalt 90 och ett som kan vänta 45. Därför:

- Är teknikern i Strängnäs ledig tar hen jobbet i Strängnäs, eftersom körningen är kortast.
- Är hen fullbokad och jobbet är akut åker någon från Eskilstuna.
- Kan jobbet vänta får det vänta på den lokala teknikern.
- Bara tekniker med rätt behörighet räknas, och en behörighet som har gått ut räknas inte.

Plattformens firmasida visar hur många som utgår från varje kontor.

## 24. Kontroller i formulären

Samma regler gäller när ett jobb läggs in och när det ändras (`jobTimesProblem` i `core/validate.ts`):

| Fel                                    | Besked                                                           |
| -------------------------------------- | ---------------------------------------------------------------- |
| Sista datum före tidigaste             | "Sista datum ligger före tidigaste datum."                       |
| Sista datum som redan passerat         | Bara om det ändrats. Ett gammalt jobb kan ha ett passerat datum. |
| Tidsfönster som slutar före det börjar | "Tidsfönstret ska sluta efter att det börjar."                   |
| Tidsfönster utanför allas arbetstid    | "Tidsfönstret ligger utanför arbetstiden (07:00–16:00)."         |
| Egen tid under 15 minuter              | Till exempel en nolla                                            |
| Egen tid över fyra veckors heltid      | Troligen en extra nolla                                          |

Dessutom:

- **Adressen** söks medan den skrivs och visar alltid var den hamnade (avsnitt 8.2). Utan ort söker den inte.
- **Önskad tekniker** listar bara dem som kan göra jobbet. Byts jobbtypen nollställs valet.
- **Nya tekniker** får ingen gissad hemadress. Har firman ett kontor börjar de där, annars visar kortet att hemadressen saknas.
- **En tekniker utan arbetsdagar** får en varning, eftersom hen aldrig får några jobb.
- **Att ersätta eller tömma firmans data** (Exempeldata, Töm firman, Läs in fil) kan bara administratören, och firmans namn står kvar.

## 25. Det som hittades när appen provades på riktigt

Den 7 december lades appen ut på riktig Supabase, och Christian provade den som en planerare skulle. Det här hittades. Allt är rättat och har ett test där det gick.

| Det som hände                                                           | Orsak                                                                                      | Rättat                                                                           |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| "Hittar inte orten" för en adress i Strängnäs                           | Formuläret frågade bara den inbyggda ortlistan, som mest täcker Stockholm                  | Söker på nätet medan man skriver                                                 |
| Jobb "fick inte plats"                                                  | Adresser utan ort hamnade i Torvalla och Malmö, 50–60 mil bort                             | Ingen sökning utan ort, varning för långa avstånd, förklaringen "för långt bort" |
| "Får inte kontakt med servern, 192 ändringar väntar"                    | Exempeldatan och ett eget jobb hade samma jobbnummer, och synken lade in före den tog bort | Borttagna jobb tas bort först. Felrutan visar serverns svar.                     |
| "45 min = 45 min" i jobbkortet                                          | Uträkningen visades även för moment utan antal                                             | "ca 45 min", uträkningen bara när antalet spelar roll                            |
| Firman saknade tekniker men inget sades förrän ett jobb inte planerades | Ingen kontroll av en tom firma                                                             | En ruta överst med "Lägg in tekniker" och "Fyll med exempeldata"                 |

När det var rättat gicks alla flöden igenom på samma sätt, med frågan "vad kan en vanlig användare råka skriva eller göra?". Det hittade:

| Det som kunde hända                                                                                | Rättat                                                        |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Ett jobb gick att flytta för hand till en lördag, en semesterdag eller en tekniker utan behörighet | `checkPin` nekar med en förklaring (avsnitt 7.5)              |
| "Tomt bolag" bytte ut personalen mot fyra påhittade tekniker                                       | "Töm firman" tar bort jobb och tekniker, namnet står kvar     |
| Exempeldatan bytte firmans namn                                                                    | Namnet står kvar                                              |
| En planerare kunde ersätta hela firmans data                                                       | Bara administratören                                          |
| En ny tekniker fick den första teknikerns hemadress                                                | Ingen gissad adress                                           |
| "Starta jobbet" gick att trycka på ett jobb nästa vecka                                            | Bara på jobbets dag, eller senare om det blev missat          |
| Egen tid 0 minuter, sista datum som passerat, tidsfönster 18–20                                    | Kontrolleras i båda formulären (avsnitt 24)                   |
| En tom firma skapades och skickades upp om nätet saknades vid första start                         | Appen visar felet i stället                                   |
| En tekniker utan koppling kunde se andras dagar                                                    | Ett besked i stället                                          |
| En administratör kunde ta bort sig själv                                                           | Inte i appen, och databasen spärrar den sista administratören |
| Appen kunde läsa fel persons roll i en firma med flera                                             | Läser bara den inloggades egen rad                            |
| Servern nekades sina egna funktioner                                                               | Rättigheter för servicenyckeln, och ett test                  |
| Ett felmeddelande med "J-1501" tolkades som att servern var nere                                   | Bara riktiga nätfel räknas som nätfel                         |
| Två tester gick sönder när klockan passerade ett fast klockslag                                    | Tiderna i testerna räknas från idag                           |

## 26. Säkerhetskopior

Varje natt kl 02:15 sparar databasen en kopia av varje firmas inställningar, tekniker, jobbtyper och jobb (`snapshot_all`, schemalagd med `pg_cron`). Kopiorna sparas i 30 dagar i tabellen `org_snapshots`. En kopia för den egna firman är någon hundra kilobyte, så gratisplanen räcker länge.

Under Inställningar → Säkerhetskopior kan firmans administratör:

| Knapp                    | Vad som händer                                                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ta en kopia nu           | En kopia av läget just nu. Högst en i minuten.                                                                                                                       |
| Återställ                | Två tryck. Först sparas en kopia av läget just då ("Före en återställning"). Sedan ersätts firmans tekniker, jobbtyper, jobb och inställningar med kopians innehåll. |
| Lägg tillbaka valda jobb | Efter återställningen listas jobben som är nya eller ändrade sedan kopian. De som kryssas i läggs tillbaka i den nyare versionen, utan att något annat ändras.       |
| Ångra återställningen    | Återställer kopian som togs precis före. Allt blir som innan.                                                                                                        |

Det täcker två fall: ett fel i appen som förstör data, och en användare som råkar ta bort eller ändra mycket. Det senaste som gjorts går inte förlorat, eftersom det ligger kvar i kopian "Före en återställning" och kan läggas tillbaka jobb för jobb.

**Detaljer som är viktiga:**

- Räknaren för jobbnummer går aldrig bakåt vid en återställning, så att ett nummer inte delas ut två gånger.
- Kalendern synkas en gång efter återställningen, i stället för en gång per jobb.
- Andra enheter får det återställda vid nästa synk. Synkens trevägsjämförelse (avsnitt 16) gör att en enhet som har ändrat något under tiden behåller sin ändring, och allt annat följer servern.
- Innehållet i kopiorna läses bara av databasens egna funktioner. Appen får listan med datum och antal, och bara administratören ser den.

**Vad det inte skyddar mot:** att hela databasen går förlorad. Kopiorna ligger i samma databas. För det behövs Supabases egna säkerhetskopior (Pro-planen) eller en export till en annan plats (avsnitt 20).

**Testat:** `npm run test:db` prövar att natten tar en kopia per firma, att bara administratören ser och återställer, att ett jobb som lagts till efter kopian syns i skillnaden och går att lägga tillbaka, att kalendern bara får ett anrop vid återställningen, och att knappen inte går att trycka två gånger samma minut. I skarp drift är en kopia tagen och listad i appen.

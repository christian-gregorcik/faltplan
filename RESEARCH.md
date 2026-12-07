# Research: schemaläggning för installationsfirmor

Underlag för Fältplan. Kunderna är sol- och installationsfirmor med 3–10 tekniker. De bokar i Google Kalender idag. Jobben tar från en timme upp till flera dagar och har adress och uppskattad tid.

## 1. Vad dagens system gör

**ServiceTitan** (USA, störst inom hantverk och installation). Deras _Schedule Assistant_ föreslår datum, tid och tekniker. Den rangordnar teknikerna efter hur lite körtid jobbet lägger till. Rutten börjar och slutar hemma hos teknikern. Den tar bara med tekniker som har ett pass den dagen, rätt behörighet för jobbtypen och tillräckligt med ledig tid. Ovanpå det finns en dispatchtavla med drag och släpp.

**Skedulo** har sammanställt vad tekniker vill ha i en app:

- kundinfo och historik innan de kommer fram
- att appen fungerar offline
- foto, signatur och formulär direkt i telefonen
- få steg och förifyllda fält
- att dagens schema syns direkt
- vägbeskrivning mellan jobben
- ett enkelt sätt att säga till kontoret om de blir sena

**Fieldly** (svenskt) gör samma sak för hantverkare: kalender, arbetsorder, checklistor i mobilen, foto, tid och material.

**Slutsats:** ingen av dem är byggd för en firma med fyra tekniker. De är tunga att komma igång med och prissatta för större bolag. Luckan är ett enkelt verktyg som tar emot jobben och planerar själv.

## 2. Hur jobben ser ut

| Jobb                  | Tid i branschen                                                                                                                            | Standard i Fältplan                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Solceller, villa      | 1–3 dagar. Bara paneler tar ungefär en dag, paneler och batteri en till två dagar, stora anläggningar två till tre.                        | 285 min fast + 10 min per panel, två montörer. 16 paneler ger 7 h 25 min. 40 paneler delas på två dagar. |
| Batteri               | Uppgiften från beställaren: cirka 4 h.                                                                                                      | 240 min, en tekniker.                                                                                    |
| Laddbox               | En standardinstallation har upp till 15 m kabel, ett hål i väggen och vid behov en jordfelsbrytare i befintlig central. Görs dagtid 07–16. | 150 min med 20 m kabel. 1,5 min per meter.                                                               |
| Service/felsökning    | 1–2 h (uppgiften).                                                                                                                         | 90 min.                                                                                                  |
| Platsbesök            | Görs före offert, med besiktning av taket.                                                                                                 | 60 min.                                                                                                  |
| Värmepump luft/vatten | Ungefär en arbetsdag för två.                                                                                                              | 300 min, två montörer.                                                                                   |
| Byte av elcentral     | Halv till hel dag.                                                                                                                         | 150 min fast + 6 min per grupp. 10 grupper ger 4 h.                                                      |

**Viktigt:** siffrorna är startvärden. Appen sparar när teknikern startar och avslutar ett jobb. Under Inställningar → Jobbtyper visas verkligt snitt mot uppskattning. Med en knapp skrivs standardtiderna om efter det. Så blir uppskattningarna bättre för varje vecka som går.

## 3. Regler och egenkontroll

- **Egenkontroll.** Elinstallatören ska dokumentera sin egenkontroll. Varje jobbtyp har en checklista som teknikern bockar av i appen: infästning, tätning av genomföringar, skyltning av säkerhetsbrytare, isolationsprovning, brandcellsgränser, foto före och efter, och färdiganmälan till nätägaren.
- **Batterier.** Sedan 1 juli 2025 kräver Boverket särskilda brandskyddsåtgärder när ett energilager över 20 kWh installeras i en byggnad. Det finns med i batteriets checklista.

## 4. Planeringsproblemet

Det här är ett ruttplaneringsproblem med tidsfönster (VRPTW). Det finns fyra branschkrav ovanpå:

1. **Behörigheter.** Alla får inte göra allt.
2. **Två tekniker samtidigt.** Solceller och värmepump kräver två montörer som måste börja samtidigt.
3. **Flerdagarsjobb.** De måste ligga på arbetsdagar i följd med samma lag. Helgdagar räknas bort.
4. **Lovade tider.** Jobb som kunden redan har fått en tid för får inte flyttas.

**Metod:** billigaste insättning, enligt Campbell & Savelsbergh (2004). Jobben läggs in ett i taget där de kostar minst. Kostnaden är extra körtid plus straff för senare dag och för redan full dag. Sedan förbättras planen med 2-opt inom varje rutt, och med flytt av hela jobb mellan dagar och tekniker. För 4 tekniker och 30 jobb över 21 dagar tar det under 0,1 sekund. För 14–20 tekniker och 65–120 jobb tar det 0,1–0,3 sekunder för de flesta firmor, så planeringen kan köras vid varje ändring.

**Restid:** från vägnätet, med OSRM (OpenStreetMap) eller Google Routes, som en matris i förväg. Varje stopp får 5 minuter för parkering och lastning. Fågelvägen används bara som reserv när en sträcka saknas.

Den reserven testades mot vägnätet på 9 112 sträckor runt Stockholm. Fågelvägen gånger 1,3, med 35 km/h de första 10 km och 75 km/h därefter, hamnar i snitt 13 % fel. Det duger för en grov ordning men inte för ett schema som ska hålla. Därför används vägnätet.

## 5. Designbeslut

- **Två lägen på samma data.** _Enkel_ har tre flikar (Nytt jobb, Schema, Min dag) och planerar automatiskt. _Pro_ lägger till tavla med drag och släpp, karta, jobblista med filter, låsning, egna tider, partner och inställningar.
- **Teknikern ser en sak i taget.** Min dag visar nästa jobb öppet, med stora knappar för Navigera, Ring och Sms, och sedan Starta och Klart.
- **Frysning.** Dagens jobb flyttas inte när nya jobb kommer in, eftersom kunderna redan har fått sina tider. Antalet dagar går att ställa in.
- **Handflytt låser.** Ett jobb som planeraren drar till en ny plats blir låst. Motorn planerar resten runt det.
- **Google Kalender.** Varje tekniker kan exportera en .ics-fil. Varje besök har en länk som öppnar en färdig kalenderhändelse. Firmans administratör kan också koppla firmans Google-konto, och då får varje tekniker en egen kalender som följer planen (`supabase/functions/google-calendar`).

## Källor

- ServiceTitan, Use Schedule Assistant: https://help.servicetitan.com/docs/use-schedule-assistant
- Skedulo, What Do Field Service Techs Want in a Mobile App?: https://www.skedulo.com/blog/what-do-field-service-techs-want-in-mobile-app/
- EnergySage, How long does it take to install solar panels?: https://energysage.com/solar/how-long-does-it-take-to-install-solar-panels
- Skellefteå Kraft, Laddbox standardinstallation: https://skekraft.se/laddboxstandardinstallation
- Boverket, Brandskydd i energilager: https://www.boverket.se/sv/byggande/sakerhet/brandskydd/brandskydd-i-energilager/
- Boverket, Installation av solceller: https://www.boverket.se/sv/energiguiden/energirenovera-smahus/5.valja_atgarder/solel/
- Campbell & Savelsbergh (2004), Efficient Insertion Heuristics for Vehicle Routing and Scheduling Problems, Transportation Science 38(3): https://myweb.uiowa.edu/acampbll/papers/CampbellSavelsbergh_EfficientInsertion.pdf

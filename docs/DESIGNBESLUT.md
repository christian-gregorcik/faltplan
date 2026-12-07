# Fältplan – designbeslut

Det här dokumentet förklarar varför Fältplan är byggt som det är: vilka problem lösningen utgår från, vilka val som gjordes och vad som valdes bort. Hur det är byggt finns i [TEKNISK-DOKUMENTATION.md](TEKNISK-DOKUMENTATION.md).

## Utgångspunkten

Uppdraget var en schemaläggningsfunktion för installationsfirmor med många jobbtyper och flera partner. Först var utgångsläget 3–4 tekniker per firma. Kunderna har i stället 10–20 tekniker och elektriker, och de större tar jobb i två eller tre kommuner från ett lager. Planeraren och vyerna är gjorda för den storleken (beslut 24, 25 och 31). Leverantören kan sälja både programmet och planeringen som tjänst (beslut 28). Idag planerar firmorna i Google Kalender. Jobben har en uppskattad tid och en adress. De flesta tar 2–3 timmar, men spannet är 1 timme till en hel dag. En batteriinstallation tar cirka 4 timmar.

Problemet med Google Kalender är inte att den är dålig, utan att den inte vet någonting om jobben:

- Den vet inte hur lång tid en installation tar.
- Den vet inte vem som får göra den.
- Den vet inte hur långt det är mellan kunderna.
- Den vet inte att en solcellsinstallation kräver två personer som börjar samtidigt.

Planeraren håller allt det i huvudet. Det fungerar med två tekniker men blir ett heltidsjobb med fyra.

Målet blev därför: **planeraren matar in jobbet, systemet gör pusslet, teknikern ser sin dag.**

## Vad tekniker och planerare brukar ha problem med

Underlaget kommer från hur de stora systemen (ServiceTitan, Fieldly, Skedulo) beskriver sina användares problem, och från vad som är typiskt för sol- och elinstallation. Källor finns i [RESEARCH.md](../RESEARCH.md).

| Problem                                              | Vad Fältplan gör                                                                                                                                              |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schemat bygger på gissade tider, så dagarna spricker | Tiden räknas från moment och antal, till exempel antal paneler eller meter kabel. Verklig tid sparas och jämförs, och standardtiderna kan justeras efter den. |
| För mycket körning, rutter i fel ordning             | Restid från vägnätet och optimering av ordningen (2-opt). Dagens rutt öppnas i Google Maps med ett tryck.                                                     |
| Fel person skickas till fel jobb                     | Behörigheter per tekniker och krav per jobbtyp. Ett par räcker om de tillsammans har behörigheterna.                                                          |
| Tvåmannajobb där den ena står och väntar             | Båda får samma starttid. Den som bor närmare åker senare.                                                                                                     |
| Kunden har fått en tid som sedan flyttas             | Dagens jobb är frysta. Handflyttade jobb ligger fast.                                                                                                         |
| Akuta ärenden välter hela veckan                     | Akut planeras först. Det flyttar bara jobb som inte är lovade till kund.                                                                                      |
| Teknikern har inte kundinformationen på plats        | Min dag visar adress, telefon, anteckning, moment och egenkontroll. Navigera, ring och sms "på väg" finns som knappar.                                        |
| Egenkontroll och foto glöms bort                     | Checklista per jobbtyp, hämtad ur riktiga kontrollplaner. Appen varnar om något saknas när jobbet avslutas. Foto tas direkt i appen.                          |
| Appar som är tunga och kräver många steg             | Enkel-läget har tre flikar. Ett nytt jobb kräver tre fält: typ, kund och adress.                                                                              |
| Systemet säger nej utan att förklara                 | Jobb som inte får plats visas med orsak, till exempel "Ingen aktiv tekniker har behörighet: vp". En nekad flytt säger vad den krockar med.                    |

## Beslut

### 1. Två lägen på samma data

**Valt:** Enkel och Pro som två vyer över samma data och samma motor.

**Varför:** en firma med tre tekniker och ingen planerare vill bara mata in jobb och se schemat. En firma med en planerare vill kunna styra. Två separata produkter hade betytt dubbla buggar och att data inte går att flytta mellan dem. Nu går det att byta läge när som helst.

**Bortvalt:** att bygga in alla val i ett gränssnitt med "avancerat"-knappar överallt. Det blir rörigt för den som inte behöver det.

### 2. Planeringen körs i webbläsaren

**Valt:** planeringsmotorn är ren TypeScript utan beroenden (`core/`) och körs i klienten.

**Varför:**

- **Snabbt:** för 3–10 tekniker tar planeringen hundradels sekunder. Den kan köras vid varje ändring, och planeraren ser resultatet direkt.
- **Fungerar offline:** viktigt för tekniker i källare och på landsbygden.
- **Billigt och enkelt att drifta:** ingen server behövs för grundfunktionen.
- **Flyttbart:** samma kod kan köras i en Web Worker eller en Edge Function utan ändringar, eftersom den inte beror på React eller webbläsaren.

**Bortvalt:**

- _Extern optimeringstjänst_ (Google Route Optimization, Routific). Kostar per anrop, kräver nät och gör firman beroende av en leverantör för kärnfunktionen.
- _Matematisk optimering med lösare_ (OR-Tools, MIP). Ger bättre lösningar på stora problem men kräver en server, tar sekunder till minuter och är svårare att förstå och ändra. För några tekniker och några dussin jobb i veckan ger en heuristik i praktiken samma resultat.

### 3. Billigaste insättning plus förbättring

**Valt:** jobben läggs in ett i taget där de kostar minst. Sedan förbättras planen med 2-opt inom varje rutt och genom att flytta hela jobb.

**Varför:**

- **Standard i branschen** för ruttplanering med tidsfönster (Campbell och Savelsbergh 2004).
- **Lätt att bygga ut:** nya regler blir ett villkor i insättningen.
- **Förklarbar:** går ett jobb inte in någonstans vet motorn varför, och kan säga det.

**Akut först, störst först:** stora och bundna jobb, som tvåmannajobb, flerdagarsjobb och jobb med sista datum, läggs in först. De är svårast att få plats med. Små jobb fyller sedan luckorna.

### 4. Kostnadsfunktion i minuter

**Valt:** allt räknas om till "minuter körning". Ett normalt jobb har straffet 90 per dag det skjuts. Det betyder att planeraren hellre kör 90 minuter extra än skjuter jobbet en dag.

**Varför:** en enhet gör vikterna begripliga och lätta att justera. Alla vikter finns i en fil (`scheduler/costs.ts`) med en kommentar var.

**Bortvalt:** abstrakta poäng och viktade summor utan enhet. De går inte att resonera om.

### 5. Hårda och mjuka regler

**Valt:**

- **Hårda regler:** behörighet, arbetstid plus tillåten övertid, kundens tidsfönster, lovade tider (±15 min) och handflyttade tider (±5 min). En insättning som bryter mot någon av dem godkänns inte.
- **Mjuka regler:** sista datum, önskad tekniker och jämn fördelning.

**Varför:** ett schema som bryter mot arbetstiden eller mot en tid kunden har fått är fel, även om det ser bra ut. Ett jobb som inte får plats före sitt sista datum ska däremot planeras ändå och flaggas. Att det inte hamnar någonstans alls är sämre.

**Överträdelser i minuter, inte antal:** en dag som redan är fem minuter sen ska inte kunna bli två timmar sen. Med antal hade båda räknats som en överträdelse.

### 6. Fryst idag, låst vid handflytt

**Valt:**

- Jobb inom frysperioden (standard 1 dag, alltså idag) flyttas inte när nya jobb kommer in.
- Ett jobb som planeraren flyttar för hand låses.
- Ett jobb som aldrig påbörjades på sin dag planeras om framåt, även om det var låst.

**Varför:** det största problemet med automatisk planering är att den flyttar saker som människor redan har lovat. Kunden har fått sin tid, och teknikern har packat bilen. Låsning gör att planeraren alltid kan ta över, och att motorn planerar resten runt det.

**Handflytt kontrolleras först:** en flytt som krockar med ett lovat jobb, eller som gör dagen för lång, nekas med en förklaring. Annars hade planen tyst hamnat sent på kvällen.

### 7. Restid från vägnätet

**Valt:** körtid från ett riktigt vägnät (OSRM/OpenStreetMap, eller Google Routes med trafik), hämtad i förväg som en matris och sparad i en cache.

**Varför:** jag testade att räkna med fågelvägen gånger en vägfaktor. Det blev i snitt 13 % fel mot vägnätet på 9 112 sträckor runt Stockholm, och mycket mer runt vatten och broar. Över en dag med fem stopp kan det betyda en halvtimme. Ett schema som inte håller är värre än inget schema.

**Varför en matris i förväg:** planeraren gör tusentals uppslag per körning och måste vara synkron och snabb. Ett nätverksanrop per sträcka hade gjort varje planering till sekunder eller minuter.

**Varför två källor:**

- **OSRM** är gratis, kräver ingen nyckel och fungerar direkt från webbläsaren.
- **Google** ger trafik, men kostar per element och måste gå via en server så att nyckeln inte läcker.

**Reserv:** saknas en sträcka används en uppskattning, och den visas med ≈ så att ingen tror att den är exakt.

**Inbyggd data:** demon har körtider mellan alla demo-adresser och 67 orter runt Stockholm inbyggda. Den fungerar då även utan nät, till exempel i en sandlåda eller på ett möte med dålig täckning.

### 8. Ingen kartleverantör

**Valt:** kartan ritas som SVG med vägens form från OSRM, utan kartbilder.

**Varför:**

- Kartbilder (Google Maps, Mapbox) kräver API-nyckel, kostar, och fungerar inte offline eller i miljöer som blockerar externa resurser.
- Planeraren behöver se ordningen och var rutterna går. Det behöver inte vara gatunamn i bakgrunden.
- Navigering sker ändå i Google Maps, med ett tryck.

**Bortvalt:** Leaflet med OpenStreetMap-kartbilder. Det är en bra nästa steg i en hostad version, men det hade gjort demon beroende av nätet.

### 9. Lagring bakom ett gränssnitt

**Valt:** appen sparar på enheten och synkar med en server bakom gränssnittet `Remote`. Det finns två servrar: demons, som ligger i webbläsaren, och Supabase.

**Varför:** demon och utvecklingen ska fungera utan konto eller server, och produktionen ska kunna dela data mellan planerare och tekniker. Med ett gränssnitt behöver ingenting i appen veta vilken som används.

**Supabase:** Postgres med radnivåsäkerhet ger flera kunder i samma databas utan risk för läckage mellan bolag. Realtime gör att teknikern ser ändringar direkt. Edge Functions håller API-nycklar borta från webbläsaren. Det passar också ett team som redan använder TypeScript.

**Teknikerns behörighet via RPC:** RLS kan inte begränsa vilka kolumner som ändras. En tekniker ska kunna bocka av egenkontrollen men inte flytta jobbet. Därför går teknikerns ändringar via en databasfunktion som bara släpper igenom de fälten.

### 10. Planen sparas på jobbet

**Valt:** besöken sparas på jobbet (`job.assignment`), inte i en egen tabell.

**Varför:** jobbet och dess plan ändras alltid tillsammans, och ett flerdagarsjobb har flera besök. En vy (`visits`) packar upp besöken till rader för rapporter, behörighet och kalendersynk.

**Bortvalt:** en normaliserad besökstabell. Den är bättre för stora volymer, men varje planering hade blivit hundratals raderingar och insättningar.

### 11. Google Kalender: export först, synk sen

**Valt:** `.ics` per tekniker och en Google Kalender-länk per besök fungerar direkt. Med servern kopplar firmans administratör firmans Google-konto, och varje tekniker får en egen kalender som följer planen (beslut 37).

**Varför:** firmorna använder Google Kalender idag. Att kunna fortsätta se jobben där sänker tröskeln att börja. Synken är enkelriktad, från Fältplan till kalendern, eftersom tvåvägssynk ger konflikter som är svåra att lösa och svåra att förklara.

### 12. Mobil först

**Valt:**

- Telefonen är huvudfallet: stora tryckytor, navigering i botten, ett jobb i taget i Min dag.
- På pekskärm öppnar ett tryck på tavlan jobbet, och flytten görs i jobbkortet.

**Varför:** teknikern använder telefonen i bilen och på taket, ofta med handskar. Drag och släpp på en liten skärm med fingret blir fel lika ofta som rätt. Dessutom gör det att tavlan inte går att skrolla.

### 13. Egenkontroll inbyggd

**Valt:** varje jobbtyp har en checklista hämtad ur riktiga kontrollplaner, till exempel infästningar, tätning, skyltning, isolationsprovning, brandcellsgränser och färdiganmälan. Appen varnar om något saknas när jobbet avslutas.

**Varför:** elinstallatören ska dokumentera sin egenkontroll. Görs det på papper efteråt glöms det. För batterier finns sedan 2025 särskilda brandskyddskrav från Boverket.

### 14. En morgonrapport för den som driver tjänsten

**Valt:** ett tredje läge, Plattform, och en rapport som byggs kl 05:30 varje morgon för alla kundfirmor. Den svarar på en fråga: vad behöver vi göra idag?

**Varför:** med 20–30 firmor ringer kunden innan leverantören vet att något är fel. Många fel syns inte som en krasch. Ett jobb hamnar hos en tekniker vars elbehörighet gick ut i förra veckan. En kalendersynk slutar fungera när en Google-token går ut. En firma slutar använda appen. Allt det går att se i datan innan någon klagar, om någon tittar varje morgon.

**Alternativ:** en dashboard med grafer som man själv får tolka. Den blir inte öppnad. En rapport med tre punkter blir läst.

### 15. Regler, inte AI, för att hitta felen

**Valt:** varje kontroll är en vanlig funktion med ett tydligt gränsvärde: mer än 15 % fel tidsuppskattning, behörighet som går ut inom 30 dagar, tre gånger fler fel än förra veckan.

**Varför:**

- En regel ger samma svar varje gång och går att testa. Det finns ett test per avvikelse.
- Det går att förklara varför en firma är röd, och gränsen går att flytta.
- Det kostar inget per körning och inga kunddata skickas till någon tredje part.

En språkmodell kan senare skriva om rapporten till löptext eller föreslå åtgärder. Den ska inte avgöra vad som är fel.

### 16. Brus är det som dödar en rapport

**Valt:**

- Tre nivåer: kritisk, varning och info. Info syns bara när man öppnar firman.
- Högst tre saker under "Gör idag", kritiska först och högst en per firma.
- Enstaka fel är info. Först tre samma dag är en varning, och en tydlig ökning mot förra veckan är kritisk.
- Ett eller två jobb som inte får plats är en vanlig kö och blir info. Från tre blir det en varning, och akuta jobb är alltid kritiska.
- Samma sorts fynd har samma kod varje dag, så att det går att följa.

**Varför:** en rapport där 20 av 26 firmor är gula slutar man läsa efter en vecka. Demon är kalibrerad så att ungefär hälften av firmorna är gröna och de röda verkligen är trasiga.

### 17. Plattformen ser loggar, inte kunder

**Valt:** rapporten pekar ut jobb med jobbnummer och tekniker med förnamn. Plattformens personal kan läsa loggarna och rapporterna, men RLS stoppar dem från firmornas jobb och kunder. Bara serverfunktionen läser kunddata, och den skickar aldrig ut den.

**Varför:** firmorna är personuppgiftsansvariga för sina kunder. Leverantören behöver veta att jobb J-1016 ligger hos fel tekniker, men inte vem kunden är eller var hen bor. Ett test kontrollerar att inget kundnamn, ingen adress och inget telefonnummer hamnar i rapporten.

För att kunna rätta något måste supporten ändå in i firmans jobb. Det löses i beslut 21: firman öppnar själv, för en begränsad tid.

### 18. Samma kod i appen och på servern

**Valt:** kontrollerna ligger i `core/ops/` utan beroenden. Appen kör dem direkt och servern kör en ihopbyggd kopia. Restider som appen har hämtat sparas i databasen och läses av servern.

**Varför:** om servern räknar på ett annat sätt än appen ser rapporten övertid som planeraren inte ser, och då litar ingen på den. Ett test bygger rapporten både från appens data och från databasens rader och kräver att de är lika. De sparade restiderna gör också att samma sträcka inte köps från Google två gånger.

### 19. Offline först, och synk som slår ihop

**Valt:** allt sparas först på enheten. När nätet finns jämförs enhetens ändringar med serverns fält för fält, mot läget vid förra synken. Det som bara en sida ändrat går igenom. Det som båda ändrat avgörs av en fast regel per fält, och användaren får se vad som hände.

**Varför:** teknikerna står i källare och på tak utan täckning. Om appen kräver nät för att bocka av egenkontrollen blir det inte gjort, eller gjort på papper. Och om den som varit offline skriver över allt när hen kommer tillbaka, försvinner det planeraren gjort under tiden.

**Reglerna är valda efter vem som vet bäst:**

- Det teknikern gör på plats (status, egenkontroll, foton, logg) är fakta och går aldrig förlorat. En ikryssad ruta förblir ikryssad, båda sidors foton och loggrader behålls, och utfört arbete gäller även om jobbet avbokades under tiden.
- Det planeraren bestämmer (tid, tekniker, låsning) vinner över en gammal plan på en telefon som varit offline.
- Två jobb som fått samma nummer offline får olika nummer.

**Alternativ:**

- _Sist sparad vinner._ Enkelt, men någons arbete försvinner tyst. Det är det tekniker klagar mest på i de stora systemen.
- _CRDT-bibliotek (Automerge, Yjs)._ Löser allt i teorin, men gör datan svår att läsa i databasen och svår att förklara. Här räcker ett tiotal regler som går att läsa i en fil och testa en och en.
- _Låsa jobbet när någon redigerar._ Fungerar inte offline, vilket var hela poängen.

**Två vägar, inte en:** ärenden och loggar ändras aldrig efter att de skapats, så de behöver ingen sammanslagning. De ligger i en enkel kö som töms i ordning. Ärenden får sitt id i appen, så att ett ärende som skickas två gånger bara blir ett.

**Basen sparas som fingeravtryck,** inte som en kopia av datan. Det räcker för att avgöra vem som ändrat vad, och tar en bråkdel av platsen på telefonen.

### 20. Hjälp som fungerar där teknikern är

**Valt:** en hjälpknapp i menyraden och på varje jobb. Den ringer eller sms:ar supporten direkt, eller skickar ett ärende med appversion, nätstatus och de senaste felkoderna. Numret sparas på telefonen.

**Varför:** när något krånglar ute hos kund är det bråttom. Ett telefonnummer som kräver nät för att visas hjälper inte i en källare. Och den vanligaste frågan från supporten, "vilken version kör du och vad står det", ska aldrig behöva ställas. Inga kunduppgifter skickas med, bara jobbnummer om teknikern valt ett.

### 21. Firman bestämmer när supporten får gå in

**Valt:** firman väljer i inställningarna: aldrig utan att de själva slår på det, i 24 timmar när någon i firman ber om hjälp (standard), eller alltid. Firman kan stänga av när som helst. Supporten kan aldrig ge sig själv tillgång eller ändra firmans val. Det kontrolleras av databasen.

**Varför:** supporten behöver kunna rätta, annars blir det ett telefonsamtal där någon får klicka sig fram efter instruktioner. Men firmorna är personuppgiftsansvariga för sina kunder, och en leverantör som alltid kan läsa allt är svår att försvara, både mot firmorna och enligt GDPR. "Vid ärende" gör att tillgången finns precis när den behövs, utan att någon behöver komma ihåg att slå på den. Så gör de flesta seriösa system.

**Revisionsloggen skrivs av databasen,** inte av appen. Varje rad supporten ändrar i en firmas data sparas med före och efter, och firman kan inte radera loggen. Det gör att firman kan lita på den, även om appen skulle ha ett fel.

### 22. Supportens åtgärder: visa först, ändra så lite som möjligt, gå att ångra

**Valt:** varje åtgärd är en ren funktion (firmans data in, ny data ut) som återanvänder planeraren. Supporten ser exakt vad som ändras innan något sparas. De flesta åtgärder flyttar bara de jobb som fyndet gäller och låser resten medan planeraren körs. Allt går att ångra, men ångra skriver aldrig över det som ändrats efteråt.

**Varför:**

- _Visa först:_ ett misstag i en annan firmas schema går ut över deras kunder. Supporten ska veta vad som händer innan.
- _Så lite som möjligt:_ första versionen planerade om hela firman när ett jobb låstes upp, och då flyttades 20 jobb i stället för 2. Det är 18 kunder som får ny tid utan anledning.
- _Ångra:_ gör det tryggt att prova. Firman kan också ångra själv, från sina inställningar.
- _Ingen AI:_ åtgärderna är samma funktioner som planeraren och inställningarna redan använder. De gör samma sak varje gång, går att testa och går att förklara för firman. Varje fynd i morgonrapporten pekar ut jobb och tekniker med id, så att förslagen fylls i automatiskt.

**Kräver nät:** supporten kan läsa offline men inte ändra. Att ändra i en annan firmas schema utifrån en gammal kopia är för riskabelt.

### 23. Appen startar utan nät och uppdaterar när användaren vill

**Valt:** en service worker som sparar appens filer på telefonen. Sidan hämtas från nätet först, så att en ny version syns direkt, och från telefonen när nätet saknas. En ny version visas som "Uppdatera", och byter först när användaren trycker.

**Varför:** en app som inte startar utan nät hjälper inte att den kan spara offline. Och en app som byter version mitt i en avbockning tappar det som höll på att skrivas.

**Bortvalt:** ett färdigt bibliotek (Workbox, vite-plugin-pwa). Det behövs 40 rader, och då syns exakt vad som sparas och när.

### 24. Utgångspunkt per firma, val per tekniker

**Valt:** firman kan lägga in en utgångspunkt, till exempel lagret. Varje tekniker väljer om dagen börjar hemma eller där. Planeraren räknar resan från den platsen.

**Varför:** en firma med 15 tekniker som tar jobb i tre kommuner har oftast ett lager där bilarna och materialet står. Räknar planeraren från hemadressen blir varje dags första och sista resa fel, och då blir hela dagens plan fel. Men alla gör inte så: den som bor nära jobben och har material i bilen åker hemifrån. Därför valet per person.

**Bortvalt:**

- _Flera utgångspunkter per firma._ Ingen av firmorna i underlaget hade fler än ett lager. Datamodellen tålde det senare, eftersom allt går genom `startOf`. När Christian beskrev firmor med kontor i Strängnäs, Eskilstuna och Södertälje lades det till (beslut 31).
- _Ett serviceområde per firma som planeraren tvingar fram._ Jobbets adress säger redan var det ligger, och restiden avgör resten. Ett hårt område skulle bara neka jobb som går fint att köra.

### 25. Snabbare planerare och en egen tråd, i stället för en grövre plan

**Valt:** planeraren räknar bara om det som påverkas av en ändring, och körs i en egen tråd. Planen är densamma som förut.

**Varför:** med 10–20 tekniker tog en planering upp till 9,5 sekunder, och den körs vid varje ändring. Den enkla vägen är att pröva färre alternativ. Det provades (bara de 12 bästa paren per dag för tvåmannajobb) och gav upp till 18 jobb utan plats per firma. Det är sämre för firman än att vänta. Med rätt cache tar samma plan 0,1–0,3 sekunder för de flesta firmor.

Tråden behövs ändå, eftersom en telefon är flera gånger långsammare än en dator och ett skärmlås på en halv sekund känns som att appen hänger. Ändringen syns direkt och planen kommer strax efter.

**Bortvalt:** att flytta planeringen till servern. Då slutar den fungera utan nät, och det är där teknikerna oftast står.

### 26. En stabil plan före den kortaste körningen

**Valt:** jobb som redan har en dag läggs tillbaka hos samma lag, samma dag och i samma ordning. Att flytta dem kostar extra. Ett nytt akut jobb får knuffa undan högst ett jobb som kan vänta.

**Varför:** när jag lade in ett nytt solcellsjobb i demofirman flyttade planeraren 15 andra jobb. Varje flytt kan vara ett samtal till en kund som redan har fått sin tid, och en tekniker vars vecka ändras. En planerare skulle aldrig göra så. Lite längre körning är billigare än det.

**Bortvalt:** att frysa allt som redan är planerat. Då får ett akut läckage vänta till nästa vecka. Därför får brådskande jobb knuffa, men bara ett jobb och bara när helheten blir bättre.

### 27. Visa luckorna, fyll dem inte automatiskt

**Valt:** fliken Beläggning visar hur full varje tekniker är och var luckorna finns, med jobbtyperna som ryms och kunderna som kanske kan ta en tidigare tid. Morgonrapporten larmar när tekniker står utan jobb.

**Varför:** planeraren lägger redan jobben så tidigt det går. En lucka betyder att det saknas jobb som får göras då, oftast för att kunden har bett om ett senare datum eller för att teknikern saknar en behörighet. Det löser ett samtal till kunden eller en säljinsats, inte en algoritm.

**Bortvalt:** att automatiskt flytta fram jobb förbi kundens tidigaste datum. Kunden har valt datumet.

### 28. Planering som tjänst med samma verktyg som firman

**Valt:** leverantörens planerare använder samma tavla, beläggning och jobbformulär som firman, inne i Plattform. Varje ändring kräver tillgång, loggas hos firman och går att ångra.

**Varför:** två verktyg för samma schema glider isär. Med samma verktyg ser firman exakt vad planeraren ser, och en firma kan gå från att köpa planeringen till att planera själv utan att något byts ut. Loggen gör att firman kan lita på det som händer i deras schema.

**Bortvalt:** att låta planerarna logga in som firman. Då syns inte vem som gjorde vad, och tillgången går inte att styra.

### 29. Säkerhet i databasen och i servern, inte bara i appen

**Valt:** varje regel om vem som får se och ändra vad ligger i databasen (radregler och funktioner) och i serverfunktionerna. Appen visar bara det som databasen redan har bestämt.

**Varför:** appens kod går att läsa och ändra för den som vill. Det enda som går att lita på är det som körs på servern. Säkerhetsgenomgången hittade två serverfunktioner som litade på det appen skickade, och de är rättade (teknisk dokumentation, avsnitt 21).

**Också valt:**

- _Ett tak för Google-restider per firma och dag_, i databasen. Ett fel i en loop ska inte kunna bli en faktura.
- _Typsnitten i appen_, inte från Google Fonts. Då skickas inga IP-adresser till Google, och säkerhetspolicyn kan stänga ute alla sajter utom de appen behöver.
- _En strikt säkerhetspolicy (CSP)_ utan `unsafe-inline`. Det gick, eftersom appen inte har någon inbäddad kod. Den stoppar det mesta som en inskjuten rad kod skulle vilja göra.
- _Uppgraderingar till versioner som varit ute minst två veckor._ De flesta skadliga paket upptäcks och dras tillbaka inom några dagar.

**Bortvalt:** att kryptera det som sparas på enheten. Nyckeln skulle behöva ligga på samma enhet, så det skyddar inte mot den som har telefonen. Skärmlås på telefonen, och att utloggning tömmer enheten, gör mer nytta.

### 30. Konton bara genom inbjudan

**Valt:** ingen kan registrera sig själv. Leverantören bjuder in firmans första administratör, och administratören bjuder in sin personal och väljer roll. En tekniker kopplas till sig själv i personallistan och ser bara sin egen dag.

**Varför:** en firma som planerar kundbesök har kunders namn, adresser och telefonnummer i appen. Ett konto som vem som helst kan skapa är en dörr som alltid står på glänt. En inbjudan gör också att rätt roll sätts från början, i stället för i efterhand.

**Också valt:**

- _Inbjudan går via en serverfunktion._ Bara servicenyckeln kan skapa konton, och den nyckeln får aldrig ligga i appen.
- _Databasen vägrar att lämna en firma utan administratör._ Annars kan en firma låsa ute sig själv med ett klick.
- _Utloggning tömmer telefonen_ på jobb, kö och inloggning. Nästa person på samma telefon ser inget.
- _Två steg för leverantörens personal, och kravet ligger i databasen._ Deras konton når alla firmor, så ett läckt lösenord får inte räcka. Teknikerna slipper koden, eftersom deras konto bara når den egna dagen.

**Bortvalt:** inloggning med Google eller Microsoft. Det är bekvämt, men många montörer har inget jobbkonto hos någon av dem, och en firma vill inte att personalens privata konton blir nyckeln till kundernas uppgifter.

### 31. Flera kontor, och samma kostnad avgör vem som åker

**Valt:** en firma kan ha flera kontor, till exempel i Strängnäs, Eskilstuna och Södertälje. Varje tekniker utgår från ett kontor eller hemifrån. Planeraren har ingen särskild regel för "närmaste kontor först". Den räknar körtid och väntan i samma enhet och tar det som kostar minst.

**Varför:** en regel som "ta alltid Strängnäs först" blir fel så fort Strängnäs är fullbokat. Med kostnader blir det rätt av sig självt. Ett akut jobb kostar 400 minuters körning per dag det skjuts upp, ett normalt 90 och ett som kan vänta 45. Är teknikern i Strängnäs ledig tar hen jobbet, eftersom körningen är kortast. Är hen fullbokad i två dagar och jobbet är akut åker någon från Eskilstuna (cirka 30 minuter), men ett jobb som kan vänta får vänta på den lokala teknikern.

**Bortvalt:** att låta planeraren låna tekniker mellan firmor. Det är en affärsfråga, inte en planeringsfråga.

### 32. Gissa aldrig när underlaget saknas

**Valt:** när appen inte vet något säger den det, i stället för att gissa. En adress utan ort slås inte upp. En ny tekniker får ingen hemadress förrän den skrivs in. En firma som inte gick att hämta visas inte som en tom firma.

**Varför:** varje gissning gav ett fel som syntes långt senare och på fel ställe. "Svanvägen 12" hamnade i Östersund, och felet syntes först som "får inte plats" på tavlan, inte i adressfältet. En ny tekniker fick en kollegas hemadress, och felet hade synts som konstiga restider. En tom firma som skapats utan nät hade skrivit över den riktiga när nätet kom tillbaka. Ett "jag vet inte" där felet uppstår går att rätta direkt. En gissning gör inte det.

**Också valt:** _visa alltid var adressen hamnade_, med orten utskriven, och varna när den ligger mer än 15 mil från firman. Användaren ser då själv det som appen inte kan veta.

### 33. Samma regel på ett ställe

**Valt:** kontrollerna av ett jobbs datum och tider finns i en funktion (`jobTimesProblem`) som båda formulären använder. En handflytt prövas mot samma villkor som planeraren själv följer: arbetsdagar, frånvaro, helgdagar och behörigheter.

**Varför:** formuläret för nya jobb kontrollerade att sista datum inte låg före tidigaste, men det gjorde inte redigeringen. Planeraren valde aldrig en lördag, men en handflytt kunde göra det. Två ställen med samma regel glider isär, och skillnaden märks först när någon gör det ovanliga.

### 34. Prova som en användare, och skriv ett test för det som hittas

**Valt:** efter att appen lades ut på riktigt provades den som en planerare skulle använda den, och sedan gicks varje flöde igenom med frågan "vad kan en vanlig användare råka skriva eller göra?". Varje fel som hittades fick ett test innan det räknades som rättat.

**Varför:** alla automatiska tester var gröna när de första felen hittades, eftersom testerna använde exempeldata med orter runt Stockholm och aldrig skrev en adress utan ort. Ett test prövar bara det någon har tänkt på. En riktig användare med sin egen adress hittade på fem minuter det som 102 tester missade. Listan över det som hittades står i teknisk dokumentation, avsnitt 25.

### 35. Nycklar som ingen människa behöver se

**Valt:** nyckeln som nattjobbet använder för morgonrapporten skapas av databasen med slumpade tecken och ligger i Supabase Vault. Serverfunktionen frågar databasen om nyckeln stämmer. Ingen kopierar den mellan två ställen.

**Varför:** en nyckel som ska stå på två ställen måste någon läsa, kopiera och klistra in, och då hamnar den i en chatt, en anteckning eller en skärmbild. Det säkraste är en nyckel som aldrig visas. Samma tanke ligger bakom att inbjudan går via en serverfunktion: servicenyckeln finns aldrig i appen.

### 36. Google bara där det gör skillnad, och aldrig så att det kostar

**Valt:** planeringen räknar med OpenStreetMap. När planen är klar hämtas Googles restid med trafik bara för sträckorna som teknikerna kör idag, vid den tid de körs, och dagen tidsätts om med dem. Ett tak i databasen håller det under Googles gratiskvot för alla firmor tillsammans.

**Varför:** det var Googles restider som efterfrågades, och de är bättre än OpenStreetMap på det som spelar roll: när teknikern är framme hos kunden idag. Men en hel matris för demofirman är 36 000 sträckor, och Google ger 5 000 gratis i månaden. Planeringen behöver många restider men tål en uppskattning. Dagens rutt behöver få restider men ska stämma. Att dela upp det så ger Googles noggrannhet där kunden märker den, till ingen kostnad.

**Spärrarna:** taket räknas i databasen innan Google anropas, nyckeln finns bara på servern, och Googles provkonto drar aldrig pengar utan en egen uppgradering. När taket är nått står planen kvar med OpenStreetMaps tider. Inget slutar fungera.

**Bortvalt:** _Google för hela matrisen med ett lägre tak._ Då hade planen bytt källa mitt i månaden, och samma jobb hade fått olika restider beroende på dag.

### 37. Firmans eget Google-konto, och appen rör bara sina egna kalendrar

**Valt:** varje firma kopplar sitt eget Google-konto i appen, med ett tryck. Appen får bara skapa kalendrar och skriva i dem den själv har skapat. Kontots nyckel sparas krypterad i databasen och visas aldrig. En ändring i planen når kalendern via en utlösare i databasen, och varje natt synkas allt från början.

**Varför:** firmorna planerar idag i Google Kalender, så det är där teknikerna redan tittar. Ett gemensamt konto för alla firmor hade blandat ihop deras kunder. En nyckel som klistras in för hand hade behövt hanteras av en människa (beslut 35). Den snävaste behörigheten gör att firman kan säga ja utan att lämna ut resten av sin kalender. Nattens synk gör att ett missat anrop rättar sig själv.

**Bortvalt:** _att skriva i teknikernas egna kalendrar._ Det kräver behörighet till hela kalendern för varje person. En egen Fältplan-kalender per tekniker går att dela med teknikern och att ta bort utan att något annat påverkas.

### 38. Säkerhetskopior som administratören själv kan använda

**Valt:** databasen sparar en kopia av varje firma varje natt i 30 dagar. Administratören kan återställa en kopia i appen, se vilka jobb som är nyare än kopian och lägga tillbaka dem, eller ångra hela återställningen.

**Varför:** gratisplanen hos Supabase har inga säkerhetskopior som går att återställa själv, och en återställning av hela databasen hade ändå tagit med alla firmor. Det vanliga felet är inte att servern går sönder utan att någon tar bort fel saker, eller att en bugg skriver fel data. Då ska firman kunna gå tillbaka själv, utan att förlora det som gjorts sedan i natt.

**Bortvalt:** _att återställa allt utan att visa skillnaden._ Då hade dagens nya jobb försvunnit utan att någon märkte det.

### 39. Kalendern i omgångar, i Googles takt

**Valt:** databasen säger till kalendern en gång per sparning i stället för en gång per jobb. Ändras fler än tio jobb på en gång märks firman, och en full synk körs inom en minut. Funktionen skickar i jämn takt, gör högst 240 ändringar per körning och lämnar resten till nästa minut.

**Varför:** provet i drift. 176 jobb på en gång gav 176 samtidiga anrop, Google svarade "Quota exceeded" och ett besök kom aldrig fram. Den fulla synken som skulle rätta det slog i samma tak. Felet syntes inte i testerna, för där finns ingen Google. Ett system som ska tåla en stor import eller en omplanering måste räkna med att den andra sidan har ett tak.

**Bortvalt:** _att be Google om ett högre tak._ Det skjuter bara problemet framför sig, och en firma som importerar ett år av jobb hade slagit i det ändå.

### 40. En granskare som inte har sett koden

**Valt:** efter rättelsen i beslut 39 fick en separat granskare, utan kännedom om hur koden kommit till, gå igenom dagens ändringar och försöka hitta fel. Den hittade bland annat ett lås som vem som helst kunde släppa, ändringar som kunde gå förlorade om en körning dog, fel som försökte igen varje minut för alltid, och att en återställd säkerhetskopia skapade en andra uppsättning kalendrar. Allt är rättat, med ett test per fel i databastesterna, och provat i drift.

**Varför:** den som skrivit koden ser vad den ska göra, inte vad den gör. Testerna jag själv skrev hade inte fångat något av det här.

## Medvetet bortvalt

| Funktion                        | Varför den inte är med                                                                                                                 |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Tvåvägssynk med Google Kalender | Konflikter när någon ändrar i kalendern. Enkelriktat är förutsägbart.                                                                  |
| Kartbilder                      | Kräver nyckel och nät. SVG räcker för planering, och navigering sker i Google Maps.                                                    |
| Inloggning i demon              | Demon ska kunna öppnas och provas direkt. Inloggningen hör till Supabase-läget.                                                        |
| Automatiska sms till kund       | Kräver en sms-leverantör och samtycke. Teknikern kan skicka "på väg" från sin telefon med ett tryck.                                   |
| Fakturering, offert och lager   | Andra system gör det. Fältplan ska göra en sak bra och kunna kopplas till dem.                                                         |
| Google för hela planeringen     | En hel restidsmatris med Google kostar pengar redan för en firma. Google används bara för dagens färdiga rutter (beslut 36).           |
| Lösare för optimal planering    | Behövs inte i den här storleken, och kräver server. Kan läggas till bakom samma gränssnitt om firmorna växer.                          |
| Larm dygnet runt                | En morgonrapport räcker för det här. Larm under dagen kan läggas till med samma kontroller, men bara för kritiska fynd.                |
| CRDT-bibliotek för synken       | Ett tiotal läsbara regler räcker och går att testa en och en. Datan förblir vanliga rader i databasen.                                 |
| Supporten ändrar offline        | Att ändra i en annan firmas schema utifrån en gammal kopia är för riskabelt. Supporten kan läsa offline.                               |
| Extern övervakningstjänst       | Sentry och liknande ser krascher men inte att en behörighet har gått ut. Felloggen här vet vilken firma och vilken version det gäller. |

## Om jag fortsatte

1. **Egen e-post och svenska mejltexter** för inbjudan och inloggningslänkar. Resend skickar redan morgonrapporten från en egen domän, men inloggningsmejlen går fortfarande genom Supabase inbyggda e-post, som bara räcker för test.
2. **Adressökningen via en egen serverfunktion med cache.** Nominatim tillåter ett anrop i sekunden, och adressen ska inte gå direkt från webbläsaren till en tredje part i drift.
3. **Planera bara om de dagar som påverkas** av en ändring. Planeringen är redan snabb och körs i en egen tråd, men den tyngsta demofirman tar 1,5 sekunder.
4. **Prova synken utan nät med två riktiga telefoner.** En tekniker har loggat in, startat och avslutat ett jobb på en riktig telefon mot det riktiga projektet. Offline med två telefoner samtidigt är inte provat. Flytta enhetens kopia till IndexedDB om firmorna har många foton.
5. **Automatiska sms:** bekräftelse vid bokning och "på väg".
6. **Statistik per jobbtyp och partner:** uppskattad mot verklig tid, körning per jobb och beläggning per vecka.
7. **Följa ett fynd över flera dagar** i plattformsvyn, och se hur lång tid det tog att rätta.
8. **En vy utan kundkolumner för supporten,** så att supporten inte ens tekniskt kan läsa kundens namn och telefon.
9. **Dela teknikerns Fältplan-kalender med teknikerns egen e-post,** så att den syns i hens telefon utan att planeraren gör något.
10. **En säkerhetskopia utanför Supabase,** till exempel en export varje vecka, så att även en förlorad databas går att återskapa.
11. **Låta Google granska appen.** Kopplingen fungerar, men Google visar en varning om att appen inte är verifierad tills granskningen är gjord.
12. **Slack för morgonrapporten,** om leverantören hellre vill ha den där än i mejlen. Koden finns, det saknas bara en webhook.

# Fältplan

Fältplan är schemaläggning för sol- och installationsfirmor. Så här fungerar den:

1. Planeraren lägger in ett jobb med typ, kund och adress.
2. Appen räknar ut hur lång tid jobbet tar.
3. Appen väljer tekniker med rätt behörighet och planerar varje teknikers dag med kortast körning på vägnätet.
4. Teknikern ser sin dag i telefonen, även utan nät, och når supporten med en hjälpknapp.

Skrivet i TypeScript med React och Vite. Fungerar på telefon, surfplatta och dator.

## Dokumentation

- [Teknisk dokumentation](docs/TEKNISK-DOKUMENTATION.md): arkitektur, datamodell, planeringsmotorn, restider, lagring, Supabase, inloggning, morgonrapporten, offline och synk, support, drift och test.
- [Designbeslut](docs/DESIGNBESLUT.md): varför saker är gjorda som de är, och vad som valdes bort.
- [Research](RESEARCH.md): branschens tider, vad tekniker vill ha, och källor.

## Prova

- **Demo utan inloggning:** hela appen i en HTML-fil, med påhittade firmor och tekniker.
- **Riktig drift:** https://faltplan.pages.dev, kopplad till Supabase. Inloggning bara genom inbjudan, så den behöver ett konto. Leverantörens personal loggar in i två steg med en kodapp.

## Kom igång

Kräver Node 20 eller senare.

```bash
npm install
npm run dev            # utvecklingsserver på http://localhost:5173
npm run check          # typkontroll, lint och 128 tester
npm run build          # produktionsbygge i dist/
npm run build:single   # hela appen i en HTML-fil i dist-single/ (demo)
npm run build:server   # morgonrapportens kärna till supabase/functions/morning-report/
```

Utan Supabase sparas allt i webbläsaren. Första gången fylls appen med exempeldata: en firma med 14 tekniker och 176 jobb på riktiga gator runt Stockholm, ungefär två veckors arbete. De flesta hämtar bil och material på firmans lager i Sundbyberg, några åker hemifrån.

## Storlek

Byggd för firmor med 10–20 tekniker och elektriker, där de större tar jobb i två eller tre kommuner, ibland från flera kontor. En planering tar 0,1–0,3 sekunder för de flesta sådana firmor och körs i en egen tråd, så appen svarar direkt medan den räknar.

Planen är stabil. Ett nytt jobb flyttar inte jobb som kunderna redan har fått tider för. Ett akut jobb får knuffa undan ett jobb som kan vänta, men inte fler.

## Flera kontor

En firma med kontor i till exempel Strängnäs, Eskilstuna och Södertälje lägger in dem under Inställningar, och väljer vilket kontor varje tekniker utgår från. Planeraren tar den som har rätt behörighet och kortast väg. Är den närmaste fullbokad och jobbet akut åker någon från ett annat kontor. Kan jobbet vänta, väntar det på den lokala teknikern.

## Alla ska ha något att göra

Fliken Beläggning på tavlan visar hur full varje tekniker är de närmaste två veckorna, och var det finns luckor. För varje lucka står vilka jobbtyper teknikern kan ta, och vilka kunder som har ett jobb längre fram och kanske vill ha en tidigare tid. Morgonrapporten larmar när tekniker saknar jobb nästa arbetsdag.

Hur Supabase kopplas på står i [teknisk dokumentation, avsnitt 14](docs/TEKNISK-DOKUMENTATION.md#14-drift).

## Två lägen

|           | Enkel                                     | Pro                                              |
| --------- | ----------------------------------------- | ------------------------------------------------ |
| Passar    | Små firmor där teknikerna planerar själva | Kontor med en planerare                          |
| Flikar    | Nytt jobb, Schema, Min dag                | Tavla, Karta, Jobb, Nytt, Min dag, Inställningar |
| Planering | Automatisk när ett jobb sparas            | Automatisk, plus drag och släpp på tavlan        |

Båda lägena använder samma data, så man kan byta när som helst.

## Utan nät och med hjälpknapp

Appen fungerar utan nät. Allt sparas på enheten och skickas när nätet är tillbaka. Har någon annan ändrat samma sak under tiden slås ändringarna ihop, och teknikerns arbete på plats går aldrig förlorat. En rad överst säger när man är offline och vad som väntar.

Hjälpknappen ringer eller sms:ar supporten, eller skickar ett ärende med appversion och felkoder. Numret fungerar utan nät.

Prova i demon: tryck på den gröna punkten och slå på "Låtsas att nätet är borta". Öppna demon i en flik till, så har du två telefoner mot samma server.

## Google Kalender och restider

Firmans administratör kopplar firmans Google-konto under Inställningar → Google Kalender. Varje tekniker får då en egen kalender där, "Fältplan – namn", som följer planen av sig själv. Appen rör bara kalendrar som den har skapat.

Planeringen räknar restider med OpenStreetMap. För dagens färdiga rutter hämtas Googles restid med trafik, vid den tid teknikern ska köra, och dagen tidsätts om. Ett tak i databasen håller det under Googles gratiskvot, så det kostar ingenting. Se [teknisk dokumentation, avsnitt 8 och 11](docs/TEKNISK-DOKUMENTATION.md#81-restid).

## Säkerhetskopior

Varje natt sparas en kopia av varje firmas data, 30 dagar bakåt. Administratören kan återställa en kopia i appen och sedan lägga tillbaka jobb som gjorts efter den, eller ångra återställningen. Se [avsnitt 26](docs/TEKNISK-DOKUMENTATION.md#26-säkerhetskopior).

## Inloggning och säkerhet

Ingen kan skapa ett konto själv. Firmans administratör bjuder in sin personal och väljer roll: en tekniker ser bara sin egen dag, en planerare hela planen. Leverantörens personal, som når alla firmor, loggar in i två steg.

Behörigheterna ligger i databasen och serverfunktionerna, inte i appen. En firma ser aldrig en annan firmas data, leverantören kommer bara in när firman har sagt ja, och allt den gör loggas. Säkerhetsgenomgången och vad som är kvar står i [teknisk dokumentation, avsnitt 21–22](docs/TEKNISK-DOKUMENTATION.md#21-säkerhet).

## Provad på riktigt

Appen lades ut på riktig Supabase och provades som en planerare skulle använda den. Adresser utan ort som hamnade i fel del av landet, exempeldata som fastnade i synken och ett jobb som gick att flytta till en lördag hittades och rättades, och resten av flödena gicks igenom på samma sätt. Listan finns i [teknisk dokumentation, avsnitt 25](docs/TEKNISK-DOKUMENTATION.md#25-det-som-hittades-när-appen-provades-på-riktigt).

```bash
npm audit            # 0 sårbarheter
npm run test:db      # 106 kontroller av databasens behörigheter mot en tom lokal Postgres
```

## Plattform

Ett tredje läge för den som driver tjänsten åt många firmor. Varje morgon kl 05:30 körs kontroller på alla firmor och resultatet blir en kort rapport:

- **Gör idag:** de tre viktigaste sakerna, kritiska först.
- **Planering:** firmorna som köper planeringen som tjänst, med de som behöver en planerare mest överst. Planeraren öppnar firmans tavla och lägger schemat åt dem. Allt loggas hos firman och går att ångra.
- **Alla firmor** med röd, gul eller grön status och nyckeltal.
- **Ärenden** från teknikernas hjälpknapp.
- **Felloggen** från alla appar.

Kontrollerna letar efter dubbelbokningar, tekniker utan jobb, jobb hos tekniker utan giltig behörighet, behörigheter som går ut, jobbtyper som ingen kan göra, tidsuppskattningar som slår fel, ofullständig egenkontroll, fel som ökar och firmor som slutat använda appen. Rapporten innehåller aldrig kundens namn eller adress.

Supporten kan rätta det som är fel direkt från rapporten: flytta jobb till en tekniker med behörighet, förlänga en förnyad behörighet, markera en sjuk tekniker, rätta en adress eller justera standardtiderna. Den ser först vad som ändras, och allt går att ångra. Firman bestämmer själv när supporten får gå in.

I demon finns 25 påhittade firmor med 10–20 tekniker var. Tolv har en inlagd avvikelse och var tredje köper planeringen. Se [teknisk dokumentation, avsnitt 15–19](docs/TEKNISK-DOKUMENTATION.md#15-plattformen-och-morgonrapporten).

## Struktur

```
src/core/     Domänen: datamodell, planeringsmotor, restider, synkens regler och supportens
              åtgärder. Inget React.
src/core/ops/ Morgonrapportens kontroller och demofirmorna.
src/data/     Lagring och synk (demo eller Supabase), kö för ärenden, felloggen.
src/server/   Morgonrapportens kärna för servern.
src/ui/       Gränssnittet: vyer, komponenter och tillstånd.
supabase/     Databasschema med RLS, support, revisionslogg och säkerhetskopior, och Edge Functions för
              inbjudan, Googles restider, Google Kalender och morgonrapporten.
build/        Service worker och Cloudflare Pages-worker.
docs/         Teknisk dokumentation och designbeslut.
```

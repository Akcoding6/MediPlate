# MediPlate (werknaam)

Medische voedingslog-app: loggen voor een gezondheidsdoel (minder zout, cholesterol, ...),
met productfoto's en een dashboard voor de diëtist. Geeft **geen** medisch advies.

## Mappen

| Map | Wat |
|---|---|
| `app/` | De telefoon-app (Expo / React Native, TypeScript, Expo Router) |
| `app/src/app/` | Schermen (`index.tsx` = welkom, `lookup.tsx` = product zoeken) |
| `app/src/lib/` | Kleuren, Open Food Facts-koppeling, Supabase-client |
| `app/scripts/import-nevo.mjs` | Zet de NEVO-tabel (RIVM) om naar SQL |
| `supabase/migrations/` | Database-opzet (tabellen + beveiliging per gebruiker); 0001 en 0002 zijn gedraaid |
| `dashboard/` | Website voor diëtisten (Vite + React): patiëntcodes maken, log en doelen bekijken |

## Diëtist-dashboard starten

```powershell
cd dashboard
npm run dev
```

Open http://localhost:5173. Instellingen staan in `dashboard/.env.local` (zie `.env.example`, alleen de publieke key).
Een nieuw account is eerst een gewone gebruiker. Diëtist maken (SQL Editor in Supabase):

```sql
update public.profiles set role = 'dietitian', display_name = 'Naam diëtist'
where id = (select id from auth.users where email = 'email@van.dietist');
```

## App starten

```powershell
cd app
npm start
```

Scan de QR-code met de **Expo Go**-app op je telefoon, of druk op `w` voor de browser.

## Fase 0: wat jij nog moet doen

1. **Supabase-account** aanmaken op supabase.com en een project maken in regio **EU (Frankfurt)**.
2. In het project: **SQL Editor** → inhoud van `supabase/migrations/0001_init.sql` plakken → *Run*.
3. `app/.env.example` kopiëren naar `app/.env` en de **URL** en de **publieke (anon/publishable) key** invullen
   (Project Settings → API). Nooit de service-role/secret key in de app zetten.
4. **NEVO** downloaden via rivm.nl/nevo (je gaat daar akkoord met hun licentie), opslaan in `data/`
   en draaien: `cd app` en dan `npm run import:nevo -- ../data/<bestand>.csv`.
   Daarna `supabase/seed/nevo_foods.sql` in de SQL Editor uitvoeren.
5. Naam checken als merk (BOIP / EUIPO) en domein.

## Productdata

- **Open Food Facts**: barcodes, foto's, voedingswaarden. Barcode-API is open; de oude zoek-API vraagt
  sinds kort een login, dus zoeken gaat via `search.openfoodfacts.org`. Toon altijd "Bron: Open Food Facts".
  Niet elk product heeft voedingswaarden (bijv. AH-ontbijtkoek zonder zoutwaarde): de app toont dan "unknown",
  nooit 0.
- **NEVO** (RIVM): algemene producten, betrouwbaar, veel voedingsstoffen.
- Later: GS1 Data Source (officiële fabrikantdata).

## Waarden tussen [haakjes]

Doelwaarden en drempels zijn tijdelijk en moeten medisch gecontroleerd worden (`goals.medically_reviewed`).

## CoFID (UK generic foods)

UK users (the default country) get generic foods from McCance and Widdowson's Composition of
Foods Integrated Dataset 2021 (OHID, Open Government Licence v3.0, 2,886 foods).

1. Download `McCance_Widdowsons_Composition_of_Foods_Integrated_Dataset_2021..xlsx` from
   https://www.gov.uk/government/publications/composition-of-foods-integrated-dataset-cofid
   into `data/cofid/CoFID_2021.xlsx` (gitignored).
2. `pip install openpyxl` and `python app/scripts/import-cofid.py data/cofid/CoFID_2021.xlsx`
   → writes `supabase/seed/cofid_foods.sql` (gitignored). Gluten is estimated (no allergen data).
3. Run `supabase/migrations/0005_cofid.sql`, then the seed file, in the Supabase SQL editor.

The app searches with `search_generic(q, src)`: `cofid` for the UK, `nevo` for the Netherlands.

## NEVO (Dutch generic foods: appel, rijst, aardappel...)

1. Download the NEVO table yourself at https://www.rivm.nl/nevo (NEVO-online, "download" → CSV/TXT); you accept the RIVM licence there. Save it as `data/nevo.csv` (the `data/` folder is not committed).
2. In `app/`: `npm.cmd run import:nevo -- ../data/nevo.csv` → writes `supabase/seed/nevo_foods.sql` and prints which columns it matched.
3. Run that SQL in the Supabase SQL editor (after migration `0003_nevo_search.sql`).
4. The app shows NEVO results ("Generic food · NEVO") above the branded products. Source shown: NEVO-online, RIVM.

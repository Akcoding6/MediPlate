# MediPlate: start here

This is the source code of the original app, the same version as the Android APK of 17 December 2026.
`README.md` has the full notes (mostly Dutch).

## Folders

| Folder | What it is |
|---|---|
| `app/` | The phone app (Expo / React Native, TypeScript) |
| `app/src/app/` | The screens |
| `app/src/lib/` | Goals, calculations, Open Food Facts, sync |
| `dashboard/` | The website for dietitians (Vite + React) |
| `supabase/migrations/` | The database structure and access rules |

## Run it

1. In `app/`, run `npm install` and then `npm start`.
2. In `dashboard/`, run `npm install` and then `npm run dev`.

## Not included

- **Database keys.** Account, sync, the dietitian link and the generic food search need a Supabase project. See `app/.env.example` and `dashboard/.env.example`. Never commit keys.
- **The CoFID and NEVO tables.** `README.md` explains how to download and import them.

Medical values and limits in this code are placeholders until a doctor has reviewed them.

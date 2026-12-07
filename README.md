# STYL OPS HUB

Mobile-first team app (PWA) for STYL: Overview, Sales, Clients, Tasks, OKRs, Leave, Messages, Team.
Live: https://stylopshubprototype.netlify.app

**Sign-in:** personal Employee ID + password · first-time sign-up with work email + mobile ·
forgot / reset password by email · change password · delete account · phone notifications.
**Developers:** `/console.html` — sign-ins, failed logins, lockouts, accounts (developer accounts only).

Start with **[SETUP.md](SETUP.md)**. Security and heavy-traffic notes: [SECURITY.md](SECURITY.md).
Google Play: [PLAYSTORE.md](PLAYSTORE.md).

| Path | What |
|---|---|
| `index.html`, `styles.css`, `app.js`, `features.js` | The app |
| `auth.js` | Login screens' logic, sessions, phone notifications |
| `vendor/` | Supabase JS library (self-hosted) |
| `netlify/functions/`, `server/lib.js` | Server: login, signup, forgot, notify, delete-account |
| `console.html`, `console.js`, `console.css` | Developer console |
| `privacy.html` | Privacy Policy (needed for Google Play) |
| `sw.js`, `manifest.webmanifest`, `icons/`, `assets/` | Install, offline, notifications |
| `netlify.toml`, `_headers` | Netlify build, /api routing, security headers |
| `supabase/hub_kv.sql`, `supabase/hub_auth.sql` | Database scripts to run in Supabase |
| `.env.local` | **Private** server keys — git-ignored, never commit |

# STYL OPS HUB — Publishing to Google Play

STYL OPS HUB is a Progressive Web App. Google Play accepts it packaged as a **Trusted Web Activity
(TWA)**: a small Android app that opens the website full-screen, with no browser bar, and with
working push notifications. Updates you push to GitHub reach the Play app instantly, without a
new store release.

## What is already done in this repo
- Installable manifest with name, colours, `id`, portrait mode (`manifest.webmanifest`)
- PNG icons 192/512 and a maskable icon for Android shapes (`icons/`)
- Service worker with offline fallback and push notifications (`sw.js`)
- HTTPS + security headers (`_headers`)
- **Privacy Policy** page: `https://stylopshubprototype.netlify.app/privacy.html`
- **In-app account deletion** + a web page explaining it: `https://stylopshubprototype.netlify.app/privacy.html#delete`
- Login works with password managers (`autocomplete` set), no ads, no trackers

## Steps (about 1 hour, plus Google's review)

1. **Google Play Console** account — one-time US$25: https://play.google.com/console
   (as an organisation you'll need a D-U-N-S number).
2. Go to **https://www.pwabuilder.com**, enter `https://stylopshubprototype.netlify.app`, click
   **Package for stores → Android → Google Play**.
   - Package ID: e.g. `com.styldigital.opshub` (cannot be changed later)
   - App name: `STYL OPS HUB`, launcher name `STYL OPS HUB`
   - Notification delegation: **On**
   - Download the zip. **Keep the signing key file and its passwords safe** — you need them for every update.
3. In the zip there is an **`assetlinks.json`**. Put it in this repo at
   `.well-known/assetlinks.json`, commit and push. Check it opens at
   `https://stylopshubprototype.netlify.app/.well-known/assetlinks.json`.
   (Without this the app shows a browser bar at the top.)
   After you enable **Play App Signing**, add the **SHA-256 fingerprint from Play Console →
   Setup → App signing** to that same file too, then push again.
4. In Play Console → **Create app** → upload the `.aab` file from the zip to **Internal testing**
   first, install it on a phone, check login and notifications.
5. Fill in the store listing and policies:
   - **Privacy policy URL**: `https://stylopshubprototype.netlify.app/privacy.html`
   - **App access**: the app needs a login → give Google a **test Employee ID + password**
     (add a test member on the Team page with Employee ID e.g. `REVIEW01`, then create its account).
   - **Ads**: No ads.
   - **Target audience**: 18+, not for children.
   - **Data safety** (answers matching what the app does):
     - Collected: Name, Email address, Phone number, User IDs (Employee ID), App interactions (sign-in records), Device or other IDs (push token)
     - Purpose: App functionality, Account management, Security/fraud prevention
     - Shared with third parties: **No** (Supabase/Netlify are service providers, not "sharing")
     - Encrypted in transit: **Yes** · Users can request deletion: **Yes**
     - Account deletion URL: `https://stylopshubprototype.netlify.app/privacy.html#delete`
   - Screenshots: at least 2 phone screenshots (Login, Overview, Tasks).
   - Feature graphic 1024×500.
6. Since it's an internal company app, you can publish it as **Private (Managed Google Play)**
   so only STYL's work accounts can install it — or as a normal public listing that still
   requires an Employee ID to log in.

## iPhone
Apple's App Store doesn't accept simple web wrappers. iPhone users install it from Safari:
**Share → Add to Home Screen**. Notifications work on iOS 16.4+ once it's added to the Home Screen.

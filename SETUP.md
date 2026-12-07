# STYL OPS HUB — Phase 1 setup (personal logins, security, notifications)

Live site: **https://stylopshubprototype.netlify.app**

Phase 1 replaces the shared Company ID + team password with **personal logins**:
Employee ID + password, first-time sign-up with email + mobile number, password reset by email,
phone notifications, a developer-only console, and a locked-down database.

Do these steps once, **in order**. About 40 minutes.

---

## 1. Put the code on GitHub and connect Netlify (once) — 10 min

The login needs small server functions (`netlify/functions/`). Netlify only builds those when
the site deploys **from Git** — dragging the folder onto Netlify will NOT work for login.

1. On GitHub create a new **private** repository, e.g. `styldoitwithit/styl-ops-hub-app` (empty, no README).
2. In this folder:
   ```
   git remote add origin https://github.com/styldoitwithit/styl-ops-hub-app.git
   git push -u origin main
   ```
3. **Netlify → site `stylopshubprototype` → Site configuration → Build & deploy → Continuous
   deployment → Link repository** → GitHub → pick the repo, branch `main`.
   Build command: *(empty)* · Publish directory: `.` · Functions directory: `netlify/functions`
   (these are also set in `netlify.toml`).

After this, every push to `main` updates the site automatically.

## 2. Add the server keys in Netlify — 5 min

**Netlify → Site configuration → Environment variables → Add a variable.** Values are in the
private file **`.env.local`** in this folder (never uploaded to GitHub):

| Name | Value |
|---|---|
| `SUPABASE_URL` | `https://ntdfmyvqcmwdtqdsdgao.supabase.co` |
| `SUPABASE_ANON_KEY` | the publishable key (already in `.env.local`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API Keys → **secret / service_role key** ⚠️ tick "Contains secret values" |
| `VAPID_PUBLIC_KEY` | from `.env.local` |
| `VAPID_PRIVATE_KEY` | from `.env.local` ⚠️ tick "Contains secret values" |
| `VAPID_SUBJECT` | `https://stylopshubprototype.netlify.app` |

Then **Deploys → Trigger deploy → Deploy site**.

> Never paste the secret key or `VAPID_PRIVATE_KEY` into code, chat, or GitHub. If one leaks:
> rotate it in Supabase / make new VAPID keys, update Netlify, redeploy.

## 3. Update the database — 2 min

**Supabase → SQL Editor → New query** → paste all of [`supabase/hub_auth.sql`](supabase/hub_auth.sql) → **Run**.

⚠️ Do this **right after step 2's deploy is live**. From this moment the old shared-password app
can't read data any more — only people with personal logins can.

## 4. Give the first admin an Employee ID — 2 min

Nobody can sign up until their team member record has an **Employee ID + work email**. Admins set
these on the **Team page**, but the very first admin has to be set in SQL (change the values):

```sql
update hub_kv
set value = value || jsonb_build_object('employeeId', 'STYL001', 'email', 'finney@yourcompany.com')
where key = 'member:finney';
```

Member keys are `member:finney`, `member:samhitha`, `member:joel`, … (see Table Editor → `hub_kv`).
You can set everyone this way, or let the first admin do the rest from the app:
**Team → member → Edit → Employee ID + Work email → Save**.

## 5. Supabase Auth settings — 10 min

**Authentication → Sign In / Providers → Email:** Email provider **On**, Confirm email **On**,
Secure password change **On**.

**Authentication → URL Configuration → Redirect URLs:** add `https://stylopshubprototype.netlify.app/**`
(keep the existing web-app URLs).

**Authentication → Emails → SMTP Settings — required.** Supabase's built-in email only sends a
few emails an hour and only to your Supabase team members. Connect a real sender (Resend, Brevo,
Amazon SES, Google Workspace SMTP …) so employees receive confirmation and reset emails. Then
**Rate Limits → emails per hour** e.g. 100.

*(Optional)* **Emails → Templates:** say "STYL OPS HUB" in the Confirm signup / Reset password emails.

## 6. Create your account and make yourself a developer — 3 min

1. Open the app → **Create your account** → your Employee ID, work email, mobile, password.
2. Open the confirmation email on the same device → you're signed in.
3. In **SQL Editor**:
   ```sql
   update hub_accounts set is_developer = true where employee_id = 'STYL001';
   ```
4. Open **https://stylopshubprototype.netlify.app/console.html** → log in → you'll see every
   sign-in, failed attempt, lockout and account. Non-developers see nothing (enforced by the database).

## 7. Test

- Settings → turn on **Phone / desktop notifications** → **Send test**.
- Log out → **Forgot password?** → email link → set a new password.
- Assign a task to a teammate → their phone gets a notification.
- `/console.html` shows each of these.

---

## 8. Google Calendar (meetings, approved leave, follow-up calls) — 20 min

The app writes to **one shared Google Calendar** called "STYL OPS HUB". Admins add it to their own
Google Calendar and get Google's normal reminders. Until steps A–D are done the app works as usual
and simply skips the calendar.

**What goes on it**
- 🤝 Meetings from the **Meetings** screen (removed when cancelled)
- 🌴 Leave, once **approved** (removed if cancelled). The reason is *not* copied.
- 📞 Sales follow-up calls for open deals: 15-minute event if a time is set, otherwise all-day

**A. Create the calendar** (the Google account that should own it, e.g. the company Gmail)
1. calendar.google.com → left side **Other calendars → + → Create new calendar**.
2. Name: `STYL OPS HUB`, time zone **India Standard Time** → **Create calendar**.
3. Open its **Settings** → **Integrate calendar** → copy the **Calendar ID** (ends in `@group.calendar.google.com`).

**B. Create a service account** (Google's "robot" login for the app)
1. console.cloud.google.com → create a project, e.g. `styl-ops-hub`.
2. **APIs & Services → Library** → search **Google Calendar API** → **Enable**.
3. **IAM & Admin → Service accounts → Create service account** → name `styl-calendar` → **Done** (no roles needed).
4. Open it → **Keys → Add key → Create new key → JSON** → a file downloads. Keep it private; never put it in the code folder or GitHub.
5. Copy the service account's email (`styl-calendar@…iam.gserviceaccount.com`).

**C. Let the robot write to the calendar**
Calendar **Settings → Share with specific people → + Add people** → paste the service account email →
permission **Make changes to events** → **Send**.

**D. Add three Netlify environment variables** (Site configuration → Environment variables), then redeploy:

| Key | Value | Secret? |
|---|---|---|
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | the service account email | no |
| `GOOGLE_CALENDAR_ID` | the Calendar ID from A.3 | no |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | the `private_key` value from the JSON file — everything from `-----BEGIN PRIVATE KEY-----` to `-----END PRIVATE KEY-----\n`, exactly as it appears (the `\n`s are fine) | **yes** — tick "Contains secret values" |

Then in the app: **Settings → Google Calendar** should say **Connected**. Tap **Sync upcoming** once to
send everything already scheduled.

**E. Each admin: add the calendar and turn on reminders**
1. The calendar owner shares it with each admin's Gmail (**See all event details**, or **Make changes** if they should edit in Google).
2. The admin accepts the email → in Google Calendar, the calendar's **Settings → Event notifications** → e.g. *Notification 10 minutes before*. Also tick **Other notifications → New events** to get an email when something is added.
3. On phones: install the Google Calendar app, signed in with that Gmail, and make sure the calendar is ticked.

---

## How it works

| Feature | Where |
|---|---|
| Log in with Employee ID + password; locked 15 min after 5 wrong tries | `netlify/functions/login.js` |
| First-time sign-up (must match Employee ID + work email set on the Team page) | `netlify/functions/signup.js` |
| Forgot password email | `netlify/functions/forgot.js` |
| Phone notifications: tasks, @mentions, announcements, approvals, sign-in alerts | `netlify/functions/notify.js`, `sw.js` |
| Delete my account (Google Play requirement) | `netlify/functions/delete-account.js` |
| Login screens, sessions, notifications in the browser | `auth.js`, `app.js` |
| Database security rules, audit log | `supabase/hub_auth.sql` |
| Developer console | `console.html`, `console.js` |
| Security headers (CSP, HSTS, no framing) | `_headers` |

See [SECURITY.md](SECURITY.md) for the security design and how to handle heavy traffic.

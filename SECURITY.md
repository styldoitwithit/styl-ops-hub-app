# STYL OPS HUB — Security & traffic

For developers. What protects the app, what is still your responsibility, and what to do when
traffic grows.

## 1. How a login works

```
Phone ──POST /api/login {employee_id, password}──▶ Netlify Function (holds the secret key)
                                                    1. check input against strict patterns
                                                    2. lockout check (hub_auth_events)
                                                    3. Employee ID → email (server-side only)
                                                    4. Supabase Auth checks the password (bcrypt)
                                                    5. member still active? audit row, sign-in alert
Phone ◀── short-lived access token + refresh token ┘
Phone ──token──▶ Supabase hub_kv (Row Level Security: only active team members get in)
```

The browser never sees the secret key, anyone else's password, or other people's login emails
(except the work emails admins type on the Team page, which teammates can already see).

## 2. Before vs after Phase 1

| | Before | After |
|---|---|---|
| Login | One shared Company ID + password, written in `app.js` for anyone to read; pick any name | Personal Employee ID + password per person |
| Who can read/write the data | **Anyone on the internet** with the public key (it's in the page source) | Only signed-in, active team members |
| Who can change roles / add members | Anyone | Only admins (enforced by the database) |
| Deactivate someone | Hidden in the app only | Their login stops working everywhere |

## 3. Threats and protections

| Threat | Protection |
|---|---|
| **SQL injection** | No SQL is ever built from text. The app and server use Supabase's REST API, which sends values as parameters. Server inputs are checked against strict patterns. Database functions use `security definer set search_path`. |
| **Password guessing** | 5 wrong passwords per Employee ID, or 20 per network, in 15 min → locked (HTTP 429). Supabase Auth has its own limits on top. |
| **Finding out who works here** | Login always says "Invalid Employee ID or password". Forgot-password always gives the same answer. |
| **Stolen password** | Stored only as a bcrypt hash by Supabase Auth. 8+ chars with letters and digits. "New sign-in" phone alert to the owner. Turn on leaked-password protection in Supabase. |
| **Strangers creating accounts** | Sign-up must match an Employee ID **and** work email an admin set on the Team page; email must be confirmed. |
| **Reading data without logging in** | `hub_kv` is closed to the public key; every request needs a valid login token of an active member. |
| **Making yourself admin** | Only admins can write `member:*` records (database rule `hub_is_admin()`). |
| **XSS (injected scripts)** | Text is HTML-escaped before display. Content-Security-Policy only allows scripts from this site (`script-src 'self'`); the Supabase library is self-hosted. |
| **Clickjacking** | `X-Frame-Options: DENY`, `frame-ancestors 'none'`. |
| **Interception** | HTTPS only + HSTS. |
| **CSRF** | API is POST + JSON only and checks the `Origin` header; data calls use a bearer token, not cookies. |
| **Server code exposure** | `/server`, `/netlify`, `/supabase`, `package.json`, `*.md` return 404 (`netlify.toml`). |
| **Leaked secret keys** | Only in Netlify environment variables and the git-ignored `.env.local`. Rotate at once if exposed. |

### Known limit (plan for Phase 2)
Inside the team, the finer rules — e.g. "employees can only edit their own deals", "only managers
approve leave" — are enforced **by the app**, not yet by the database. A logged-in team member who
is also a programmer could bypass them with direct API calls (an outsider cannot). Fixing this
means moving each data type (deals, tasks, leave …) from the shared `hub_kv` table into its own
table with per-row rules. Recommended once the app holds real client data.

## 4. Ongoing checklist

- [ ] **Supabase → Advisors → Security** monthly; fix anything red.
- [ ] Keep `hub_accounts.is_developer` to the few people who need the console.
- [ ] When someone leaves: **Team → Deactivate/Remove** (blocks login immediately), and delete
      their user in Supabase → Authentication → Users.
- [ ] Turn on **MFA** for everyone with Supabase, Netlify and GitHub access.
- [ ] Purge old audit logs automatically (SQL Editor, once):
  ```sql
  create extension if not exists pg_cron;
  select cron.schedule('hub-purge-auth-events', '0 3 * * *', $$select public.hub_purge_old_auth_events()$$);
  ```
- [ ] Back-ups: Supabase Pro includes daily back-ups; turn on Point-in-Time Recovery for production.

## 5. When traffic grows — how to stop overload

**Already built in**
- Static files come from Netlify's global CDN; each phone polls every 5 s with one small query.
- Server functions scale out automatically; login / sign-up / reset are rate-limited.
- `hub_kv` values are size-limited (200 KB per key) so one client can't flood the database.
- The app prunes old messages / activity / sign-in history to keep the shared table small.

**If it gets slow or you see a spike**
1. **Netlify → Security → Firewall / Rate limiting** (Pro plans): rate-limit `/api/*`
   (e.g. 60 req/min per IP), block abusive IPs or countries. Netlify absorbs DDoS at its edge.
2. **Supabase → Authentication → Rate Limits**: lower sign-in / sign-up / email limits.
3. **Supabase → Reports → API / Query Performance**: find slow queries, add indexes.
4. **Polling**: raise `pollMs` in `app.js` (5 s → 10–15 s) to cut database reads 2–3×, or switch
   to Supabase Realtime later so phones only fetch when something changed.
5. **Scale the database**: Supabase → Project Settings → Compute and Disk → bigger instance
   (each step ≈ doubles capacity, ~2 min downtime). **Read replicas** on Pro+ for reporting.
6. Connections are pooled by Supabase (the app uses HTTPS/PostgREST, never raw DB connections).

**Monitoring**
- `/console.html`: spikes in failed logins or lockouts = someone guessing passwords.
- Supabase → Logs (Auth, API); Netlify → Logs → Functions.
- Set **usage alerts / spend limits** in Netlify and Supabase so a spike can't surprise you.

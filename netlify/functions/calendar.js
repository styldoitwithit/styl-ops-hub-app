// POST /api/calendar  (signed-in team members only; "Authorization: Bearer <access token>")
//   { type: "sync", kind: "leave" | "deal" | "meet", id }   put one item on the shared Google Calendar
//                                                           (or take it off, if it no longer qualifies)
//   { type: "status" }                                      is the calendar connected?
//   { type: "sync_all" }                                    admins: re-send every upcoming item
//
// How it works: the app writes to ONE shared Google Calendar ("STYL OPS HUB") through a Google
// service account. Admins add that calendar to their own Google Calendar and get Google's normal
// reminders. The browser only sends "kind + id"; the server reads the item from the database itself,
// so nobody can put made-up events on the calendar.
//
// Netlify environment variables:
//   GOOGLE_SERVICE_ACCOUNT_EMAIL  e.g. styl-calendar@my-project.iam.gserviceaccount.com
//   GOOGLE_SERVICE_ACCOUNT_KEY    the "private_key" value from the service account's JSON key file
//   GOOGLE_CALENDAR_ID            from Google Calendar → the calendar's Settings → "Integrate calendar"
"use strict";
const crypto = require("crypto");
const L = require("../../server/lib");

const SA_EMAIL = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || "";
const SA_KEY = (process.env.GOOGLE_SERVICE_ACCOUNT_KEY || "").replace(/\\n/g, "\n");
const CAL_ID = process.env.GOOGLE_CALENDAR_ID || "";
const TZ = "Asia/Kolkata";
const configured = () => !!(SA_EMAIL && SA_KEY.includes("PRIVATE KEY") && CAL_ID);

const OPEN_STAGES = ["lead", "contacted", "proposal", "negotiation"];
const LEAVE_LABEL = { casual: "Casual leave", sick: "Sick leave", earned: "Earned leave", unpaid: "Unpaid leave", wfh: "Work from home" };
const RX_ID = /^[A-Za-z0-9_-]{1,64}$/;
const RX_DATE = /^\d{4}-\d{2}-\d{2}$/;
const RX_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").trim().slice(0, n);

// ── Google OAuth (service account JWT → access token, cached while the function stays warm) ──
let tokenCache = { token: "", exp: 0 };
const b64url = (b) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
async function googleToken() {
  if (tokenCache.token && Date.now() < tokenCache.exp - 60000) return tokenCache.token;
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({
    iss: SA_EMAIL, scope: "https://www.googleapis.com/auth/calendar.events",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
  }));
  const sig = crypto.createSign("RSA-SHA256").update(`${head}.${claim}`).sign(SA_KEY);
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=${L.enc("urn:ietf:params:oauth:grant-type:jwt-bearer")}&assertion=${head}.${claim}.${b64url(sig)}`,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token) throw new Error(`Google token error ${r.status}: ${JSON.stringify(data).slice(0, 200)}`);
  tokenCache = { token: data.access_token, exp: Date.now() + (data.expires_in || 3600) * 1000 };
  return tokenCache.token;
}
async function gcal(method, path, body) {
  const r = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${L.enc(CAL_ID)}/events${path}`, {
    method,
    headers: { Authorization: `Bearer ${await googleToken()}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  return { ok: r.ok, status: r.status, text };
}

// Each app item always maps to the same Google event id (base32hex: 0-9 a-v), so edits update it.
const eventId = (kind, id) => "hub" + Buffer.from(`${kind}:${id}`).toString("hex");

async function upsert(evId, ev) {
  const body = { ...ev, id: evId, status: "confirmed" };
  let r = await gcal("PUT", `/${evId}`, body);               // update (also revives a deleted event)
  if (r.status === 404) r = await gcal("POST", "", body);     // first time: create
  if (!r.ok) throw new Error(`Google Calendar ${r.status}: ${r.text.slice(0, 200)}`);
}
async function removeEvent(evId) {
  const r = await gcal("DELETE", `/${evId}`);
  if (!r.ok && r.status !== 404 && r.status !== 410) throw new Error(`Google Calendar ${r.status}: ${r.text.slice(0, 200)}`);
}

// ── dates ──
const addDays = (ymd, n) => { const d = new Date(ymd + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function addMinutes(ymd, hm, mins) {
  const d = new Date(`${ymd}T${hm}:00Z`); d.setUTCMinutes(d.getUTCMinutes() + mins);
  return d.toISOString().slice(0, 19);
}
const allDay = (start, endInclusive) => ({ start: { date: start }, end: { date: addDays(endInclusive || start, 1) } });
const timed = (date, time, mins) => ({
  start: { dateTime: `${date}T${time}:00`, timeZone: TZ },
  end: { dateTime: addMinutes(date, time, mins), timeZone: TZ },
});

// ── build the Google event for one app item (null = it should not be on the calendar) ──
function buildEvent(kind, v, names, origin) {
  const nm = (id) => names[id] || id || "—";
  if (kind === "leave") {
    if (v.status !== "approved" || !RX_DATE.test(v.start || "") || !RX_DATE.test(v.end || v.start)) return null;
    const label = LEAVE_LABEL[v.type] || "Leave";
    return {
      summary: `🌴 ${nm(v.user)} — ${label}${v.half ? " (half day)" : ""}`,
      // the reason is private to the person and their approver, so it is not copied here
      description: `${label} · ${v.days ?? ""} working day(s)\nApproved by ${nm(v.decidedBy)}\n\nOpen in STYL OPS HUB: ${origin}/#/leave`,
      transparency: "transparent",
      ...allDay(v.start, v.end || v.start),
    };
  }
  if (kind === "deal") {
    if (!OPEN_STAGES.includes(v.stage) || !RX_DATE.test(v.nextFollowUp || "")) return null;
    const who = [clean(v.contact, 80), clean(v.company, 120)].filter(Boolean).join(" — ");
    const lines = [
      v.phone ? `Phone: ${clean(v.phone, 30)}` : "",
      `Owner: ${nm(v.owner)} · Stage: ${v.stage}`,
      v.value ? `Deal value: ₹${Number(v.value).toLocaleString("en-IN")}` : "",
      v.notes ? `\nNotes: ${clean(v.notes, 800)}` : "",
      `\nOpen in STYL OPS HUB: ${origin}/#/sales`,
    ].filter(Boolean);
    const when = RX_TIME.test(v.followUpTime || "") ? timed(v.nextFollowUp, v.followUpTime, 15) : allDay(v.nextFollowUp);
    return { summary: `📞 Call ${who}`, description: lines.join("\n"), ...when };
  }
  if (kind === "meet") {
    if (v.status === "cancelled" || !RX_DATE.test(v.date || "") || !RX_TIME.test(v.time || "")) return null;
    const mins = Math.min(600, Math.max(5, Number(v.duration) || 30));
    const people = (Array.isArray(v.people) ? v.people : []).map(nm).join(", ");
    const lines = [
      people ? `With: ${people}` : "",
      v.client ? `Client: ${clean(v.client, 120)}` : "",
      v.link ? `Join: ${clean(v.link, 300)}` : "",
      `Scheduled by ${nm(v.createdBy)}`,
      v.notes ? `\n${clean(v.notes, 1500)}` : "",
      `\nOpen in STYL OPS HUB: ${origin}/#/meetings`,
    ].filter(Boolean);
    return {
      summary: `🤝 ${clean(v.title, 150) || "Meeting"}`,
      description: lines.join("\n"),
      location: clean(v.place || v.link, 300) || undefined,
      ...timed(v.date, v.time, mins),
    };
  }
  return null;
}

async function nameMap() {
  const out = {};
  (await L.members()).forEach((m) => { out[m.id] = m.name || m.id; });
  return out;
}

async function syncOne(kind, id, names, origin) {
  const rows = await L.rest(`hub_kv?select=value&key=eq.${L.enc(`${kind}:${id}`)}&limit=1`);
  const v = rows?.[0]?.value;
  const ev = v && typeof v === "object" ? buildEvent(kind, v, names, origin) : null;
  const evId = eventId(kind, id);
  if (ev) { await upsert(evId, ev); return "on"; }
  await removeEvent(evId); return "off";
}

exports.handler = L.handler(async ({ headers, body, origin }) => {
  const { user } = await L.requireUser(headers);
  const acct = await L.accountByUserId(user.id);
  const me = acct ? await L.memberById(acct.member_id) : null;
  if (!L.memberActive(me)) throw new L.HttpError(403, "Your account isn't active on the team.");
  const type = String(body.type || "");

  if (type === "status") return { ok: true, connected: configured() };
  if (!configured()) return { ok: true, connected: false };   // not set up yet: the app just carries on

  if (type === "sync") {
    const kind = String(body.kind || ""), id = String(body.id || "");
    if (!["leave", "deal", "meet"].includes(kind) || !RX_ID.test(id)) throw new L.HttpError(400, "Invalid item.");
    const state = await syncOne(kind, id, await nameMap(), origin);
    return { ok: true, connected: true, state };
  }

  if (type === "sync_all") {
    if (me.role !== "admin") throw new L.HttpError(403, "Only admins can do this.");
    const from = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const rows = (await Promise.all(["leave", "deal", "meet"].map((k) =>
      L.rest(`hub_kv?select=key,value&key=like.${L.enc(k + ":*")}&limit=3000`)))).flat();
    const names = await nameMap();
    const due = (rows || []).filter((r) => {
      const [kind] = r.key.split(":"); const v = r.value || {};
      const date = kind === "leave" ? v.end : kind === "deal" ? v.nextFollowUp : v.date;
      return date && date >= from && buildEvent(kind, v, names, origin);
    }).slice(0, 60);   // stays inside the function time limit; run again for more
    let done = 0, failed = 0;
    for (let i = 0; i < due.length; i += 6) {
      await Promise.all(due.slice(i, i + 6).map(async (r) => {
        const [kind, ...rest] = r.key.split(":"); const id = rest.join(":");
        if (!RX_ID.test(id)) return;
        try { await upsert(eventId(kind, id), buildEvent(kind, r.value, names, origin)); done++; }
        catch (e) { failed++; console.error(e.message); }
      }));
    }
    return { ok: true, connected: true, done, failed };
  }

  throw new L.HttpError(400, "Unknown request.");
});

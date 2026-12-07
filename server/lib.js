// Shared server code for the STYL OPS HUB Netlify Functions (netlify/functions/*.js).
//
// Security notes
// - The Supabase secret (service role) key only lives in Netlify environment variables,
//   never in the browser or in this repo.
// - All database access goes through Supabase's REST API with values URL-encoded into
//   filters; PostgREST turns them into parameterised SQL — no string-built SQL, so no
//   SQL injection path. Inputs are also checked against strict patterns first.
// - Errors sent to the browser are generic; details go to the function log only.
"use strict";

const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const ANON_KEY = process.env.SUPABASE_ANON_KEY || "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ── validation ─────────────────────────────────────────────
const RX = {
  employeeId: /^[A-Z0-9_-]{2,32}$/,
  email: /^[^\s@<>()"',;:]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/,
  phone: /^\+?[0-9]{10,15}$/,
  memberId: /^[a-z0-9-]{1,40}$/,
};
const normEmployeeId = (v) => {
  const s = String(v ?? "").trim().toUpperCase();
  return RX.employeeId.test(s) ? s : null;
};
const normEmail = (v) => {
  const s = String(v ?? "").trim().toLowerCase();
  return s.length <= 254 && RX.email.test(s) ? s : null;
};
const normPhone = (v) => {
  const s = String(v ?? "").replace(/[\s()-]/g, "");
  return RX.phone.test(s) ? s : null;
};
// 8–72 chars (bcrypt limit), at least one letter and one number.
const validPassword = (p) =>
  typeof p === "string" && p.length >= 8 && p.length <= 72 && /[A-Za-z]/.test(p) && /[0-9]/.test(p);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const enc = encodeURIComponent;

// ── request helpers ────────────────────────────────────────
function lowerHeaders(h) {
  const out = {};
  for (const [k, v] of Object.entries(h || {})) out[k.toLowerCase()] = v;
  return out;
}
function clientIp(h) {
  const raw = h["x-nf-client-connection-ip"] || String(h["x-forwarded-for"] || "").split(",")[0] || "";
  return String(raw).trim().slice(0, 64) || "unknown";
}
function json(status, obj) {
  return {
    statusCode: status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body: JSON.stringify(obj),
  };
}

// Wrap an endpoint: POST only, same-site only, JSON body, uniform errors.
function handler(fn) {
  return async (event) => {
    if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
    const headers = lowerHeaders(event.headers);
    const host = headers["x-forwarded-host"] || headers.host || "";
    if (headers.origin) {
      let ok = false;
      try { ok = new URL(headers.origin).host === host; } catch (_) { ok = false; }
      if (!ok) return json(403, { error: "Forbidden" });
    }
    if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
      console.error("Missing SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY");
      return json(503, { error: "Sign-in isn't set up on the server yet. Please contact your admin." });
    }
    let raw = event.body || "";
    if (event.isBase64Encoded && raw) raw = Buffer.from(raw, "base64").toString("utf8");
    if (raw.length > 20000) return json(413, { error: "Request too large." });
    let body = null;
    try { body = raw ? JSON.parse(raw) : {}; } catch (_) { body = null; }
    if (!body || typeof body !== "object" || Array.isArray(body)) body = {};
    try {
      const out = await fn({
        headers,
        body,
        ip: clientIp(headers),
        ua: String(headers["user-agent"] || "").slice(0, 300),
        origin: `https://${host}`,
      });
      return json(200, out || { ok: true });
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status >= 500) console.error(e);
      return json(status, { error: status >= 500 ? "Something went wrong. Please try again." : e.message });
    }
  };
}

// ── Supabase REST (service role) ───────────────────────────
// New-style secret keys (sb_secret_...) go only in the apikey header; legacy JWT keys also as Bearer.
function serviceHeaders(extra) {
  const h = { apikey: SERVICE_KEY, "Content-Type": "application/json", ...(extra || {}) };
  if (SERVICE_KEY.startsWith("eyJ")) h.Authorization = `Bearer ${SERVICE_KEY}`;
  return h;
}

async function rest(path, { method = "GET", body, headers = {} } = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: serviceHeaders(headers),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) {
    const err = new Error(`REST ${method} ${path.split("?")[0]} -> ${r.status}: ${text.slice(0, 300)}`);
    err.status = r.status;
    err.body = text;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}

async function rpc(fn, args) {
  return rest(`rpc/${fn}`, { method: "POST", body: args });
}

async function count(path) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: "HEAD",
    headers: serviceHeaders({ Prefer: "count=exact" }),
  });
  if (!r.ok) throw new Error(`COUNT ${path.split("?")[0]} -> ${r.status}`);
  const range = r.headers.get("content-range") || "*/0";
  return Number(range.split("/")[1]) || 0;
}

// Count audit events of one type for an Employee ID or IP within a time window.
function countEvents({ event, field, value, minutes }) {
  const since = new Date(Date.now() - minutes * 60000).toISOString();
  return count(`hub_auth_events?select=id&event=eq.${enc(event)}&${field}=eq.${enc(value)}&created_at=gte.${enc(since)}`);
}

async function logEvent(event, { employee_id = null, user_id = null, ip = null, ua = null, detail = null } = {}) {
  try {
    await rest("hub_auth_events", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: { event, employee_id, user_id, ip, user_agent: ua, detail: detail ? String(detail).slice(0, 300) : null },
    });
  } catch (e) {
    console.error("logEvent failed", e.message);
  }
}

// ── Supabase Auth (GoTrue) ─────────────────────────────────
async function gotrue(path, { method = "POST", body, token, admin = false, query = "" } = {}) {
  const key = admin ? SERVICE_KEY : ANON_KEY;
  const headers = { apikey: key, "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  else if (key.startsWith("eyJ")) headers.Authorization = `Bearer ${key}`;
  const r = await fetch(`${SUPABASE_URL}/auth/v1/${path}${query}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = { raw: text.slice(0, 300) }; }
  return { ok: r.ok, status: r.status, data };
}

// Verify the caller's access token with Supabase and return the user.
async function requireUser(headers) {
  const m = String(headers.authorization || "").match(/^Bearer\s+([A-Za-z0-9._-]{20,4096})$/);
  if (!m) throw new HttpError(401, "Please log in again.");
  const r = await gotrue("user", { method: "GET", token: m[1] });
  if (!r.ok || !r.data?.id) throw new HttpError(401, "Your session has expired. Please log in again.");
  return { user: r.data, token: m[1] };
}

// ── STYL OPS HUB data ──────────────────────────────────────
async function accountByEmployeeId(employeeId) {
  const rows = await rest(`hub_accounts?select=user_id,employee_id,member_id,email&employee_id=eq.${enc(employeeId)}&limit=1`);
  return rows?.[0] || null;
}
async function accountByUserId(userId) {
  const rows = await rest(`hub_accounts?select=user_id,employee_id,member_id,email&user_id=eq.${enc(userId)}&limit=1`);
  return rows?.[0] || null;
}
// Team members are stored in hub_kv as member:<id> (managed on the Team page).
async function members() {
  const rows = await rest(`hub_kv?select=key,value&key=like.${enc("member:*")}&limit=2000`);
  return (rows || []).map((r) => r.value).filter((v) => v && typeof v === "object" && RX.memberId.test(String(v.id || "")));
}
const memberActive = (m) => !!m && m.active !== false && m.removed !== true;
async function memberById(id) {
  if (!RX.memberId.test(String(id || ""))) return null;
  const rows = await rest(`hub_kv?select=value&key=eq.${enc("member:" + id)}&limit=1`);
  return rows?.[0]?.value || null;
}

// ── device label for alerts / audit ────────────────────────
function device(ua) {
  const s = String(ua || "");
  const browser = /Edg\//.test(s) ? "Edge" : /Chrome\//.test(s) ? "Chrome" : /Firefox\//.test(s) ? "Firefox" : /Safari\//.test(s) ? "Safari" : "browser";
  if (/Android/i.test(s)) return `an Android phone (${browser})`;
  if (/iPhone|iPad/i.test(s)) return `an iPhone (${browser})`;
  if (/Windows/i.test(s)) return `a Windows PC (${browser})`;
  if (/Macintosh/i.test(s)) return `a Mac (${browser})`;
  return `a new device (${browser})`;
}
function maskEmail(email) {
  const [u, d] = String(email).split("@");
  if (!d) return "your email";
  return `${u.slice(0, 2)}${"*".repeat(Math.max(2, u.length - 2))}@${d}`;
}

// ── Web Push ───────────────────────────────────────────────
let webpush = null;
function getWebPush() {
  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return null;
  if (!webpush) {
    webpush = require("web-push");
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || "https://stylopshubprototype.netlify.app", pub, priv);
  }
  return webpush;
}

// Send a notification to every device the user turned notifications on for.
async function pushToUser(userId, payload) {
  const wp = getWebPush();
  if (!wp) return 0;
  const subs = (await rest(`hub_push_subscriptions?select=id,endpoint,p256dh,auth&user_id=eq.${enc(userId)}`)) || [];
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await wp.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(payload),
          { TTL: 3600, urgency: "high" }
        );
        sent++;
      } catch (e) {
        // 404/410 = the device unsubscribed or the app was uninstalled: clean up.
        if (e.statusCode === 404 || e.statusCode === 410) {
          await rest(`hub_push_subscriptions?id=eq.${enc(s.id)}`, { method: "DELETE" }).catch(() => {});
        } else {
          console.error("push failed", e.statusCode, e.body || e.message);
        }
      }
    })
  );
  return sent;
}

module.exports = {
  HttpError, handler, rest, rpc, count, countEvents, logEvent, gotrue, requireUser,
  accountByEmployeeId, accountByUserId, members, memberById, memberActive,
  normEmployeeId, normEmail, normPhone, validPassword, RX,
  sleep, device, maskEmail, pushToUser, enc,
};

/* =====================================================================
   STYL OPS HUB — single-page PWA
   Data sync: Supabase table `hub_kv` (key/value) when it exists → live
   across every teammate's device. If the table isn't there yet, the app
   falls back to this browser's localStorage (+ syncs between tabs).
   ===================================================================== */
'use strict';

/* ================= CONFIG ================= */
const CONFIG = {
  // Sign-in is personal (Employee ID + password) — see auth.js and netlify/functions.
  sbUrl: AUTH_CONFIG.sbUrl,
  sbKey: AUTH_CONFIG.sbKey,
  // Sync cost: each check downloads only what changed since the last one (a few bytes when nothing
  // changed). A full download runs at sign-in, when a deletion is detected, and every few minutes as a
  // safety net. Nothing is polled while the app is in the background.
  pollMs: 15000,
  fullSyncMs: 10 * 60 * 1000,
  heartbeatMs: 60000,
  onlineMs: 150 * 1000,
  awayMs: 30 * 60 * 1000,
};

/* ================= TEAM =================
   Members live in the shared store as `member:<id>` (admins can add / edit / deactivate them
   from the Team page). DEFAULT_TEAM seeds a fresh workspace. */
const ROLE_LABEL = { admin: 'Admin', manager: 'Manager', employee: 'Employee' };
const AV_COLORS = ['#8c6d2c', '#4f6276', '#7a5446', '#4d6b5a', '#5f5577', '#6f6440', '#47607a', '#7a4f55', '#3f6b68', '#6b5a3e', '#566a3f', '#6a4f6f'];
// Real STYL team. Titles/departments are neutral starting points — admins can edit them in Team → profile → Edit.
const DEFAULT_TEAM = [
  { id: 'finney',     name: 'Finney',     role: 'admin',    title: 'Administrator', dept: 'Management',       reportsTo: '',        joinedDays: 900 },
  { id: 'samhitha',   name: 'Samhitha',   role: 'admin',    title: 'Administrator', dept: 'Management',       reportsTo: '',        joinedDays: 880 },
  { id: 'joel',       name: 'Joel',       role: 'manager',  title: 'Team Manager',  dept: 'Sales & Accounts', reportsTo: 'finney',  joinedDays: 600 },
  { id: 'monisha',    name: 'Monisha',    role: 'manager',  title: 'Team Manager',  dept: 'Delivery',         reportsTo: 'samhitha', joinedDays: 580 },
  { id: 'sandhiya',   name: 'Sandhiya',   role: 'employee', title: 'Team Member',   dept: 'Delivery',         reportsTo: 'monisha', joinedDays: 300 },
  { id: 'lakshana',   name: 'Lakshana',   role: 'employee', title: 'Team Member',   dept: 'Delivery',         reportsTo: 'monisha', joinedDays: 280 },
  { id: 'mona',       name: 'Mona',       role: 'employee', title: 'Team Member',   dept: 'Delivery',         reportsTo: 'monisha', joinedDays: 260 },
  { id: 'sooraj',     name: 'Sooraj',     role: 'employee', title: 'Team Member',   dept: 'Sales & Accounts', reportsTo: 'joel',    joinedDays: 240 },
  { id: 'jeyaseelan', name: 'Jeyaseelan', role: 'employee', title: 'Team Member',   dept: 'Sales & Accounts', reportsTo: 'joel',    joinedDays: 220 },
  { id: 'dinesh',     name: 'Dinesh',     role: 'employee', title: 'Team Member',   dept: 'Sales & Accounts', reportsTo: 'joel',    joinedDays: 200 },
].map((u, i) => ({ ...u, active: true, color: AV_COLORS[i % AV_COLORS.length], email: '', phone: '' }));
let ALL_MEMBERS = [], TEAM = [], USER = {};
function refreshTeam(stored = DB.has('meta:v3') ? col('member:') : []) {   // pre-v3 stores held the old demo team
  const order = { admin: 0, manager: 1, employee: 2 };
  ALL_MEMBERS = (stored.length ? stored : DEFAULT_TEAM)
    .map(u => ({ ...u, color: u.color || AV_COLORS[Math.abs([...u.id].reduce((h, c) => h * 31 + c.charCodeAt(0), 7)) % AV_COLORS.length] }))
    .sort((a, b) => (order[a.role] ?? 3) - (order[b.role] ?? 3) || (a.joinedAt || 0) - (b.joinedAt || 0) || a.name.localeCompare(b.name));
  TEAM = ALL_MEMBERS.filter(u => u.active !== false);
  USER = Object.fromEntries(ALL_MEMBERS.map(u => [u.id, u]));
}
refreshTeam([]);   // defaults until the shared store has been read

/* ================= DOMAIN CONSTANTS ================= */
const STAGES = [
  { id: 'lead', label: 'Lead', color: 'var(--faint)', tone: 'muted' },
  { id: 'contacted', label: 'Contacted', color: 'var(--blue)', tone: 'blue' },
  { id: 'proposal', label: 'Proposal sent', color: 'var(--accent)', tone: 'accent' },
  { id: 'negotiation', label: 'Negotiation', color: 'var(--orange)', tone: 'orange' },
  { id: 'won', label: 'Won', color: 'var(--green)', tone: 'green' },
  { id: 'lost', label: 'Lost', color: 'var(--red)', tone: 'red' },
];
const STAGE = Object.fromEntries(STAGES.map(s => [s.id, s]));
const OPEN_STAGES = ['lead', 'contacted', 'proposal', 'negotiation'];
const SOURCES = ['Referral', 'Inbound call', 'Website', 'Instagram', 'LinkedIn', 'Outbound', 'Event'];
const CLIENT_STATUS = [
  { id: 'onboarding', label: 'Onboarding', tone: 'blue' },
  { id: 'active', label: 'Active', tone: 'green' },
  { id: 'at_risk', label: 'At risk', tone: 'orange' },
  { id: 'paused', label: 'Paused', tone: 'muted' },
  { id: 'churned', label: 'Churned', tone: 'red' },
];
const CSTATUS = Object.fromEntries(CLIENT_STATUS.map(s => [s.id, s]));
const SERVICES = ['Website & SEO', 'Ads', 'Content & Social', 'Design', 'Video'];
const TASK_STATUS = [
  { id: 'todo', label: 'To do', tone: 'muted' },
  { id: 'progress', label: 'In progress', tone: 'blue' },
  { id: 'review', label: 'Pending approval', tone: 'orange' },
  { id: 'done', label: 'Done', tone: 'green' },
];
const TSTATUS = Object.fromEntries(TASK_STATUS.map(s => [s.id, s]));
const PRIORITIES = ['High', 'Medium', 'Low'];
const CHANNELS = [
  { id: 'general', label: '# general' },
  { id: 'sales', label: '# sales' },
  { id: 'delivery', label: '# delivery' },
  { id: 'announcements', label: '📣 announcements' },
];

/* ================= ICONS ================= */
const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  trend: '<polyline points="3 17 9 11 13 15 21 7"/><polyline points="15 7 21 7 21 13"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M3 13h18"/>',
  check: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  tick: '<polyline points="20 6 9 17 4 12"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  cog: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
  menu: '<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>',
  moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>',
  bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  search: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/>',
  rupee: '<path d="M6 3h12M6 8h12M6 13l8.5 8M6 13h3c6.67 0 6.67-10 0-10"/>',
  clock: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>',
  alert: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  award: '<circle cx="12" cy="8" r="6"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/>',
  repeat: '<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  wifi: '<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  plane: '<path d="M17.8 19.2L16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  userPlus: '<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/>',
  chevL: '<polyline points="15 18 9 12 15 6"/>',
  chevR: '<polyline points="9 18 15 12 9 6"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><polyline points="22 6 12 13 2 6"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
};
const ic = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;
function hydrateIcons(root = document) {
  root.querySelectorAll('[data-ic]').forEach(el => { el.outerHTML = ic(el.dataset.ic, el.className || ''); });
}

/* ================= UTILITIES ================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const DAY = 86400000;
function ymd(d) { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; }
const today = () => ymd(new Date());
const dayOffset = n => ymd(Date.now() + n * DAY);
function daysBetween(a, b) { return Math.round((new Date(a + 'T00:00:00') - new Date(b + 'T00:00:00')) / DAY); }
function toDate(s) { return new Date(typeof s === 'string' && s.length === 10 ? s + 'T00:00:00' : s); }
function fmtDate(s) { if (!s) return '—'; return toDate(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }); }
function fmtDateLong(s) { if (!s) return '—'; return toDate(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); }
function fmtTime(ts) { return new Date(ts).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }); }
function fmtDateTime(ts) { return new Date(ts).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }); }
function timeAgo(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return Math.round(s / 60) + 'm ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago';
  if (s < 7 * 86400) return Math.round(s / 86400) + 'd ago';
  return fmtDate(ts);
}
const inr = n => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
function inrShort(n) {
  n = Number(n) || 0; const t = x => x.toFixed(1).replace(/\.0$/, '');
  if (n >= 1e7) return '₹' + t(n / 1e7) + 'Cr';
  if (n >= 1e5) return '₹' + t(n / 1e5) + 'L';
  if (n >= 1e3) return '₹' + t(n / 1e3) + 'K';
  return '₹' + Math.round(n);
}
const initials = name => { const p = String(name || '?').trim().split(/\s+/); return (p.length > 1 ? p[0][0] + p[1][0] : p[0].slice(0, 2)).toUpperCase(); };
function hashTone(s) { const tones = ['accent', 'green', 'orange', 'blue', 'teal', 'pink']; let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return tones[h % tones.length]; }
function greeting() { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; }
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function deviceLabel() {
  const mobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  return (mobile ? 'Mobile' : 'Desktop') + (isStandalone() ? ' app' : ' web');
}

/* ================= LOCAL PREFS ================= */
const Prefs = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem('styl_pref_' + k)); return v === null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('styl_pref_' + k, JSON.stringify(v)); } catch (e) { /* storage full / private mode */ } },
};

/* ================= STORAGE (Supabase hub_kv → fallback localStorage) ================= */
const LOCAL_KEY = 'styl_hub_kv';
const bc = ('BroadcastChannel' in window) ? new BroadcastChannel('styl-hub') : null;
function localKV() { try { return JSON.parse(localStorage.getItem(LOCAL_KEY) || '{}'); } catch (e) { return {}; } }
function saveLocalKV(kv) { localStorage.setItem(LOCAL_KEY, JSON.stringify(kv)); }

const Store = {
  mode: 'local', lastError: null, backend: 'none', artCol: null, artCache: null,
  // every request carries the signed-in person's token; the database only lets active team members in
  h(extra) { return Object.assign({ apikey: CONFIG.sbKey, 'Content-Type': 'application/json' }, AUTH.token ? { Authorization: 'Bearer ' + AUTH.token } : {}, extra || {}); },
  async init() {
    if (this.backend === 'artifact') return this.mode;
    // 1) opened as a claude.ai artifact: one live store shared by everyone the page is shared with
    if (window.claude && typeof window.claude.use === 'function') {
      try {
        const db = await Promise.race([window.claude.use('db'), new Promise(r => setTimeout(() => r(null), 8000))]);
        if (db) {
          this.artCol = db.collection('hub');
          await new Promise(res => {
            const timer = setTimeout(res, 10000);
            this.artCol.onSnapshot(snap => {
              this.artCache = snap.docs.filter(d => d.exists).map(d => ({ key: d.id, value: (d.data() || {}).v }));
              clearTimeout(timer); res();
              if (me) setTimeout(tick, 0);   // other people's changes appear within a moment
            }, err => { clearTimeout(timer); this.lastError = err && err.code; res(); });
          });
          if (this.artCache) { this.mode = 'cloud'; this.backend = 'artifact'; this.lastError = null; return this.mode; }
        }
      } catch (e) { /* fall through to the other backends */ }
    }
    // 2) Supabase table (when the page is hosted on its own site)
    try {
      const r = await fetch(`${CONFIG.sbUrl}/rest/v1/hub_kv?select=key&limit=1`, { headers: this.h(), cache: 'no-store' });
      if (r.ok) { this.mode = 'cloud'; this.backend = 'supabase'; this.lastError = null; }
      else { this.mode = 'local'; this.lastError = r.status === 404 ? 'sync table not created yet' : 'HTTP ' + r.status; }
    } catch (e) { this.mode = 'local'; this.lastError = 'offline'; }
    return this.mode;
  },
  async all() {
    if (this.backend === 'artifact') {
      if (!this.artCache) throw new Error('Shared data not loaded yet');
      return this.artCache.slice();
    }
    if (this.mode === 'cloud') {
      const r = await fetch(`${CONFIG.sbUrl}/rest/v1/hub_kv?select=key,value,updated_at&order=key.asc&limit=10000`, { headers: this.h(), cache: 'no-store' });
      if (!r.ok) throw new Error('Sync error ' + r.status);
      return await r.json();
    }
    const kv = localKV();
    return Object.keys(kv).sort().map(k => ({ key: k, value: kv[k] }));
  },
  // only for the Supabase backend: rows written at or after `sinceIso`
  async changedSince(sinceIso) {
    const r = await fetch(`${CONFIG.sbUrl}/rest/v1/hub_kv?select=key,value,updated_at&updated_at=gte.${encodeURIComponent(sinceIso)}&order=updated_at.asc&limit=2000`, { headers: this.h(), cache: 'no-store' });
    if (!r.ok) throw new Error('Sync error ' + r.status);
    return await r.json();
  },
  // only for the Supabase backend: how many rows exist (a header-only request) — a drop means something was deleted
  async count() {
    const r = await fetch(`${CONFIG.sbUrl}/rest/v1/hub_kv?select=key`, { method: 'HEAD', headers: this.h({ Prefer: 'count=exact' }), cache: 'no-store' });
    if (!r.ok) throw new Error('Sync error ' + r.status);
    const n = parseInt(((r.headers.get('content-range') || '').split('/')[1] || ''), 10);
    return Number.isFinite(n) ? n : -1;
  },
  async setMany(rows, opts = {}) {
    if (!rows.length) return;
    if (this.backend === 'artifact') {
      for (let i = 0; i < rows.length; i += 4) {   // a few at a time: the store limits concurrent writes
        await Promise.all(rows.slice(i, i + 4).map(r => this.artCol.doc(r.key).set({ v: r.value })));
      }
      return;
    }
    if (this.mode === 'cloud') {
      const now = new Date().toISOString();
      const r = await fetch(`${CONFIG.sbUrl}/rest/v1/hub_kv`, {
        method: 'POST', keepalive: !!opts.keepalive,
        headers: this.h({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
        body: JSON.stringify(rows.map(x => ({ key: x.key, value: x.value, updated_at: now }))),
      });
      if (!r.ok) throw new Error('Write error ' + r.status);
      return;
    }
    const kv = localKV(); rows.forEach(x => { kv[x.key] = x.value; }); saveLocalKV(kv);
    if (bc) bc.postMessage('changed');
  },
  set(key, value, opts) { return this.setMany([{ key, value }], opts); },
  async del(key) {
    if (this.backend === 'artifact') { await this.artCol.doc(key).delete(); return; }
    if (this.mode === 'cloud') {
      const r = await fetch(`${CONFIG.sbUrl}/rest/v1/hub_kv?key=eq.${encodeURIComponent(key)}`, { method: 'DELETE', headers: this.h() });
      if (!r.ok) throw new Error('Delete error ' + r.status);
      return;
    }
    const kv = localKV(); delete kv[key]; saveLocalKV(kv);
    if (bc) bc.postMessage('changed');
  },
};

/* ---- In-memory mirror of the store with optimistic writes ---- */
let DB = new Map();
const pending = new Map();      // key -> value | TOMB (writes not yet confirmed by the server)
const TOMB = '__deleted__';
let dataSig = '';

// Last confirmed server state + where the next "what changed?" check starts from
let SERVER = new Map(), syncCursor = 0, lastFullSync = 0;
const SYNC_OVERLAP_MS = 15000;   // re-read a short window so writes that commit slightly late are never missed
function resetSync() { SERVER = new Map(); syncCursor = 0; lastFullSync = 0; dataSig = ''; }
function noteStamp(r) { const t = Date.parse(r.updated_at); if (t > syncCursor) syncCursor = t; }

async function pull(opts = {}) {
  const incremental = Store.mode === 'cloud' && Store.backend === 'supabase';
  let full = !incremental || opts.full || !syncCursor || Date.now() - lastFullSync > CONFIG.fullSyncMs;
  if (!full) {
    const rows = await Store.changedSince(new Date(syncCursor - SYNC_OVERLAP_MS).toISOString());
    rows.forEach(r => { SERVER.set(r.key, r.value); noteStamp(r); });
    // fewer rows on the server than we hold → something was deleted: fetch everything once
    const n = await Store.count();
    if (n !== SERVER.size) full = true;
  }
  if (full) {
    const rows = await Store.all();
    SERVER = new Map();
    rows.forEach(r => { SERVER.set(r.key, r.value); if (r.updated_at) noteStamp(r); });
    if (incremental && !syncCursor) syncCursor = Date.now();
    lastFullSync = Date.now();
  }
  const m = new Map(SERVER);
  pending.forEach((v, k) => { if (v === TOMB) m.delete(k); else m.set(k, v); });
  DB = m;
  refreshTeam();
  if (me && USER[me.id]) me = USER[me.id];
  const sig = JSON.stringify([...m.entries()]);
  const changed = sig !== dataSig;
  dataSig = sig;
  return changed;
}
function put(key, value) {
  DB.set(key, value);
  pending.set(key, value);
  return Store.set(key, value)
    .then(() => { if (pending.get(key) === value) pending.delete(key); setSyncState(true); })
    .catch(() => setSyncState(false));
}
function putMany(rows) {
  rows.forEach(r => { DB.set(r.key, r.value); pending.set(r.key, r.value); });
  return Store.setMany(rows)
    .then(() => { rows.forEach(r => { if (pending.get(r.key) === r.value) pending.delete(r.key); }); setSyncState(true); })
    .catch(() => setSyncState(false));
}
function remove(key) {
  DB.delete(key);
  pending.set(key, TOMB);
  return Store.del(key)
    .then(() => { if (pending.get(key) === TOMB) pending.delete(key); setSyncState(true); })
    .catch(() => setSyncState(false));
}
async function flushPending() {
  if (!pending.size) return;
  const writes = [], dels = [];
  pending.forEach((v, k) => (v === TOMB ? dels : writes).push({ key: k, value: v }));
  try {
    if (writes.length) await Store.setMany(writes);
    for (const d of dels) await Store.del(d.key);
    writes.forEach(w => { if (pending.get(w.key) === w.value) pending.delete(w.key); });
    dels.forEach(d => { if (pending.get(d.key) === TOMB) pending.delete(d.key); });
  } catch (e) { /* retry next tick */ }
}
function col(prefix) { const out = []; DB.forEach((v, k) => { if (k.startsWith(prefix) && v && typeof v === 'object') out.push(v); }); return out; }

const Clients = () => col('client:');
const Deals = () => col('deal:');
const Tasks = () => col('task:');
const Msgs = () => col('msg:').sort((a, b) => a.ts - b.ts);
const Acts = () => col('act:').sort((a, b) => b.ts - a.ts);
const SignIns = () => col('hist:').sort((a, b) => b.ts - a.ts);
const clientById = id => DB.get('client:' + id);

/* ================= SESSION / PERMISSIONS ================= */
let me = null;
const isLead = u => !!u && (u.role === 'admin' || u.role === 'manager');
const can = {
  manageClients: () => isLead(me),
  deleteClient: () => me.role === 'admin',
  editDeal: d => isLead(me) || d.owner === me.id || d.createdBy === me.id,
  deleteDeal: () => isLead(me),
  editTask: t => me.role === 'admin' || t.assignee === me.id || t.createdBy === me.id || (me.role === 'manager' && teamIdsOf(me.id).includes(t.assignee)),
  deleteTask: t => isLead(me) || t.createdBy === me.id,
  // without a task: "is this person an approver at all"; with a task: admins approve anyone's, managers their own team's
  approve: t => !t ? isLead(me) : (me.role === 'admin' || (me.role === 'manager' && teamIdsOf(me.id).includes(t.assignee) && t.assignee !== me.id)),
  announce: () => isLead(me),
  reset: () => me.role === 'admin',
};

function presenceOf(userId) {
  const p = DB.get('presence:' + userId);
  if (!p) return { state: 'offline', ts: 0 };
  const age = Date.now() - p.ts;
  if (p.status === 'online' && age < CONFIG.onlineMs) return { state: 'online', ts: p.ts, device: p.device };
  if (p.status === 'online' && age < CONFIG.awayMs) return { state: 'away', ts: p.ts, device: p.device };
  return { state: 'offline', ts: p.ts, device: p.device };
}
function presenceText(userId) {
  const p = presenceOf(userId);
  if (p.state === 'online') return `<span class="presence-txt online">Online${p.device ? ' · ' + esc(p.device) : ''}</span>`;
  if (p.state === 'away') return `<span class="presence-txt away">Away · ${timeAgo(p.ts)}</span>`;
  return `<span class="presence-txt offline">${p.ts ? 'Last seen ' + timeAgo(p.ts) : 'Not signed in yet'}</span>`;
}
function avatar(userId, size = '', withStatus = false, noLink = false) {
  const u = USER[userId] || { name: userId || '?', color: '#64748b' };
  const st = withStatus ? `<span class="st ${presenceOf(userId).state}"></span>` : '';
  const link = !noLink && USER[userId] ? ` data-member="${esc(userId)}"` : '';
  return `<span class="av ${size}" style="background:${u.color}" title="${esc(u.name)}"${link}>${initials(u.name)}${st}</span>`;
}
const uname = id => (USER[id] ? USER[id].name : (id || '—'));
const firstName = id => uname(id).split(' ')[0];
const roleBadge = u => `<span class="role ${u.role}">${ROLE_LABEL[u.role]}</span>`;
const pill = (label, tone) => `<span class="pill tone-${tone}"><span class="d"></span>${esc(label)}</span>`;

/* `ref` ({type, id}) makes the activity row open the deal / task / client / OKR / leave it refers to */
function logAct(text, type = 'info', ref = null) {
  const id = uid();
  put('act:' + Date.now() + '_' + id, { id, user: me.id, text, type, ref, ts: Date.now() });
}

/* ================= TOASTS & NOTIFICATIONS ================= */
function toast(title, opts = {}) {
  const tone = opts.tone || 'accent';
  const el = document.createElement('div');
  el.className = 'toast' + (opts.onClick ? ' click' : '');
  const sym = { green: '✓', red: '!', orange: '!', blue: '✓' }[tone] || 'i';
  const iconHtml = opts.user ? avatar(opts.user, 'sm', false, true) :`<span class="t-ic tone-${tone}">${opts.icon || sym}</span>`;
  el.innerHTML = `${iconHtml}<div class="t-body">${esc(title)}${opts.body ? `<small>${esc(opts.body)}</small>` : ''}</div>`;
  const dismiss = () => { el.classList.add('out'); setTimeout(() => el.remove(), 200); };
  if (opts.onClick) el.addEventListener('click', () => { opts.onClick(); dismiss(); });
  $('#toasts').appendChild(el);
  setTimeout(dismiss, opts.ms || 3800);
}
function chime() {
  if (!Prefs.get('sound', true)) return;
  try {
    const ctx = chime.ctx || (chime.ctx = new (window.AudioContext || window.webkitAudioContext)());
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(880, ctx.currentTime); o.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.12);
    g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.36);
  } catch (e) { /* audio not available */ }
}
async function systemNotify(title, body, tag) {
  if (!Prefs.get('notify', false) || !('Notification' in window) || Notification.permission !== 'granted') return;
  if (!document.hidden) return;
  try {
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg) reg.showNotification(title, { body, tag, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png' });
    else new Notification(title, { body, tag, icon: '/icons/icon-192.png' });
  } catch (e) { /* ignore */ }
}

/* ---- Teams-style "something new happened" detection ---- */
let watch = null;
function setWatchBaseline() {
  const msgs = Msgs(), hist = SignIns();
  watch = {
    msgTs: msgs.length ? msgs[msgs.length - 1].ts : 0,
    histTs: hist.length ? hist[0].ts : 0,
    tasks: Object.fromEntries(Tasks().map(t => [t.id, t.status + '|' + t.assignee])),
  };
  extrasBaseline();   // leave requests (features.js)
}
function checkNew() {
  if (!watch || !me) return;
  const allMsgs = Msgs();
  const fresh = allMsgs.filter(m => m.ts > watch.msgTs && m.user !== me.id);
  if (fresh.length) {
    fresh.slice(-3).forEach(m => {
      const mentioned = new RegExp('@' + firstName(me.id) + '\\b', 'i').test(m.text);
      const ch = CHANNELS.find(c => c.id === m.channel);
      toast(`${uname(m.user)}${mentioned ? ' mentioned you' : ''} · ${ch ? ch.label : ''}`, { user: m.user, body: m.text, onClick: () => { chatChannel = m.channel || 'general'; navigate('messages'); } });
      systemNotify(`${uname(m.user)} · ${ch ? ch.label : 'STYL OPS HUB'}`, m.text, 'msg-' + m.channel);
    });
    if (currentView !== 'messages') chime();
  }
  if (allMsgs.length) watch.msgTs = Math.max(watch.msgTs, allMsgs[allMsgs.length - 1].ts);

  const hist = SignIns();
  hist.filter(h => h.ts > watch.histTs && h.user !== me.id).slice(0, 3).forEach(h =>
    toast(`${uname(h.user)} ${h.action === 'login' ? 'signed in' : 'signed out'}`, { user: h.user, body: `${fmtTime(h.ts)}${h.device ? ' · ' + h.device : ''}`, ms: 3000, onClick: () => navigate('team') }));
  if (hist.length) watch.histTs = Math.max(watch.histTs, hist[0].ts);

  const nextTasks = {};
  Tasks().forEach(t => {
    const sig = t.status + '|' + t.assignee; nextTasks[t.id] = sig;
    const prev = watch.tasks[t.id];
    if (prev === sig) return;
    const by = t.updatedBy || t.createdBy;
    if (by === me.id) return;
    const [prevStatus, prevAssignee] = prev ? prev.split('|') : [null, null];
    if (t.assignee === me.id && prevAssignee !== me.id) {
      toast(`New task from ${firstName(by)}`, { tone: 'blue', body: t.title, onClick: () => openTask(t.id) });
      systemNotify('New task assigned', t.title, 'task-' + t.id);
    } else if (t.status === 'review' && can.approve(t) && prevStatus && prevStatus !== 'review') {
      toast(`${firstName(t.assignee)} submitted a task for approval`, { tone: 'orange', body: t.title, onClick: () => openTask(t.id) });
    } else if (t.assignee === me.id && t.status === 'done' && prevStatus === 'review') {
      toast(`${firstName(by)} approved your task`, { tone: 'green', body: t.title, onClick: () => openTask(t.id) });
    } else if (t.assignee === me.id && t.status === 'progress' && prevStatus === 'review') {
      toast(`${firstName(by)} sent your task back`, { tone: 'orange', body: t.title, onClick: () => openTask(t.id) });
    }
  });
  watch.tasks = nextTasks;
  checkNewExtras();   // leave requests / decisions / comments (features.js)
}

/* ================= SEED DATA (first run only) ================= */
function buildSeed() {
  const now = Date.now();
  const ago = d => now - d * DAY;
  const C = (id, o) => ({ id, createdAt: ago(o.sinceDays || 60), createdBy: 'priya', notes: '', adsBudget: 0, email: '', ...o, since: dayOffset(-(o.sinceDays || 60)) });
  const clients = [
    C('c1', { name: 'Aurum Jewellers', industry: 'Jewellery retail', city: 'Chennai', contact: 'Lakshmi Sundar', phone: '+91 98400 11223', email: 'marketing@aurum.example', status: 'active', monthlyFee: 85000, adsBudget: 150000, services: ['Ads', 'Content & Social', 'Design'], manager: 'divya', sinceDays: 410, notes: 'Wedding-season campaign every Oct–Feb. Prefers WhatsApp for approvals.' }),
    C('c2', { name: 'Brew District Café', industry: 'Food & beverage', city: 'Bengaluru', contact: 'Nikhil Rao', phone: '+91 99860 44512', status: 'active', monthlyFee: 45000, services: ['Content & Social', 'Video'], manager: 'divya', sinceDays: 300 }),
    C('c3', { name: 'Kaveri Hospitals', industry: 'Healthcare', city: 'Coimbatore', contact: 'Dr. S. Prakash', phone: '+91 94430 77801', status: 'active', monthlyFee: 150000, adsBudget: 250000, services: ['Website & SEO', 'Ads'], manager: 'karthik', sinceDays: 160, notes: 'All ad creatives need compliance sign-off from their medical team.' }),
    C('c4', { name: 'Nimbus Realty', industry: 'Real estate', city: 'Hyderabad', contact: 'Arvind Reddy', phone: '+91 90000 51234', status: 'at_risk', monthlyFee: 120000, adsBudget: 300000, services: ['Ads', 'Video'], manager: 'karthik', sinceDays: 230, notes: 'Lead quality complaints in last review — CPL target ₹450.' }),
    C('c5', { name: 'Saffron Threads', industry: 'Fashion', city: 'Mumbai', contact: 'Ritu Shah', phone: '+91 98200 66123', status: 'active', monthlyFee: 65000, adsBudget: 80000, services: ['Content & Social', 'Design', 'Ads'], manager: 'divya', sinceDays: 95 }),
    C('c6', { name: 'GreenLeaf Organics', industry: 'FMCG', city: 'Pune', contact: 'Omkar Joshi', phone: '+91 97300 22981', status: 'onboarding', monthlyFee: 55000, services: ['Website & SEO', 'Content & Social'], manager: 'divya', sinceDays: 28 }),
    C('c7', { name: 'Zenith Fitness Studio', industry: 'Fitness', city: 'Chennai', contact: 'Ashwin Kumar', phone: '+91 98410 33456', status: 'active', monthlyFee: 38000, services: ['Content & Social', 'Video'], manager: 'divya', sinceDays: 88 }),
    C('c8', { name: 'Orbit EdTech', industry: 'Education', city: 'Bengaluru', contact: 'Neha Agarwal', phone: '+91 99000 78123', status: 'active', monthlyFee: 95000, adsBudget: 200000, services: ['Ads', 'Website & SEO'], manager: 'karthik', sinceDays: 125 }),
    C('c9', { name: 'Coastal Cruises', industry: 'Travel', city: 'Kochi', contact: 'Thomas Mathew', phone: '+91 94470 12890', status: 'paused', monthlyFee: 70000, services: ['Video', 'Design'], manager: 'priya', sinceDays: 340, notes: 'Paused for off-season. Restart planned for December.' }),
    C('c10', { name: 'Pixel Motors', industry: 'Automotive', city: 'Madurai', contact: 'Senthil Murugan', phone: '+91 98650 90123', status: 'onboarding', monthlyFee: 60000, adsBudget: 100000, services: ['Ads', 'Design'], manager: 'karthik', sinceDays: 4 }),
  ];
  const D = (id, o) => ({ id, createdAt: ago(o.ageDays || 20), updatedAt: ago(o.updDays ?? 1), createdBy: o.owner, notes: '', email: '', phone: '', services: [], ...o });
  const deals = [
    D('d1', { company: 'Kaveri Hospitals', contact: 'Dr. S. Prakash', value: 360000, stage: 'won', owner: 'karthik', source: 'Referral', wonAt: ago(155), clientId: 'c3', services: ['Website & SEO', 'Ads'], ageDays: 190, updDays: 155 }),
    D('d2', { company: 'Orbit EdTech', contact: 'Neha Agarwal', value: 285000, stage: 'won', owner: 'sneha', source: 'LinkedIn', wonAt: ago(124), clientId: 'c8', services: ['Ads'], ageDays: 150, updDays: 124 }),
    D('d3', { company: 'Saffron Threads', contact: 'Ritu Shah', value: 195000, stage: 'won', owner: 'rahul', source: 'Instagram', wonAt: ago(94), clientId: 'c5', services: ['Content & Social', 'Design'], ageDays: 120, updDays: 94 }),
    D('d4', { company: 'Zenith Fitness Studio', contact: 'Ashwin Kumar', value: 114000, stage: 'won', owner: 'rahul', source: 'Inbound call', wonAt: ago(87), clientId: 'c7', ageDays: 100, updDays: 87 }),
    D('d5', { company: 'Brew District Café — Reels upsell', contact: 'Nikhil Rao', value: 90000, stage: 'won', owner: 'sneha', source: 'Referral', wonAt: ago(58), clientId: 'c2', services: ['Video'], ageDays: 70, updDays: 58 }),
    D('d6', { company: 'GreenLeaf Organics', contact: 'Omkar Joshi', value: 165000, stage: 'won', owner: 'karthik', source: 'Website', wonAt: ago(29), clientId: 'c6', services: ['Website & SEO'], ageDays: 50, updDays: 29 }),
    D('d7', { company: 'Pixel Motors', contact: 'Senthil Murugan', value: 180000, stage: 'won', owner: 'rahul', source: 'Event', wonAt: ago(4), clientId: 'c10', services: ['Ads', 'Design'], ageDays: 32, updDays: 4 }),
    D('d8', { company: 'Lotus Interiors', contact: 'Kavya Menon', phone: '+91 98450 11002', value: 120000, stage: 'lead', owner: 'rahul', source: 'Instagram', nextFollowUp: today(), ageDays: 3 }),
    D('d9', { company: 'TrueNorth Logistics', contact: 'Rajesh Gupta', phone: '+91 99100 45321', value: 240000, stage: 'contacted', owner: 'sneha', source: 'LinkedIn', nextFollowUp: dayOffset(2), ageDays: 9 }),
    D('d10', { company: 'Spice Route Restaurants', contact: 'Imran Sheikh', phone: '+91 98860 32109', value: 150000, stage: 'proposal', owner: 'karthik', source: 'Referral', nextFollowUp: dayOffset(-1), ageDays: 16, notes: 'Proposal for 4 outlets — waiting on budget approval.' }),
    D('d11', { company: 'Vega Diagnostics', contact: 'Dr. Anjali Rao', phone: '+91 90030 87654', value: 310000, stage: 'negotiation', owner: 'karthik', source: 'Website', nextFollowUp: dayOffset(1), ageDays: 25, notes: 'Wants 3-month trial pricing. Final call tomorrow 11 AM.' }),
    D('d12', { company: 'Urban Nest Co-living', contact: 'Varun Bhat', phone: '+91 97400 22345', value: 180000, stage: 'proposal', owner: 'rahul', source: 'Outbound', nextFollowUp: dayOffset(4), ageDays: 12 }),
    D('d13', { company: 'Bloom Skincare', contact: 'Pooja Iyer', phone: '+91 98200 55678', value: 75000, stage: 'lead', owner: 'sneha', source: 'Instagram', nextFollowUp: dayOffset(6), ageDays: 2 }),
    D('d14', { company: 'Metro Dental Care', contact: 'Dr. Farhan Ali', phone: '+91 99620 77889', value: 95000, stage: 'contacted', owner: 'rahul', source: 'Inbound call', nextFollowUp: today(), ageDays: 6 }),
    D('d15', { company: 'Indigo Events', contact: 'Shalini Das', phone: '+91 98300 66541', value: 140000, stage: 'negotiation', owner: 'sneha', source: 'Event', nextFollowUp: dayOffset(3), ageDays: 19 }),
    D('d16', { company: 'Apex Builders', contact: 'Mohan Lal', value: 220000, stage: 'lost', owner: 'karthik', source: 'Outbound', lostAt: ago(20), ageDays: 45, updDays: 20, notes: 'Went with an in-house team.' }),
  ];
  const T = (id, o) => ({ id, createdAt: ago(o.ageDays || 3), updatedAt: ago(o.updDays ?? 0.5), createdBy: o.createdBy || 'divya', hours: 0, notes: '', ...o });
  const tasks = [
    T('t1', { title: 'Wedding collection carousel — 6 creatives', clientId: 'c1', service: 'Design', assignee: 'rohan', priority: 'High', status: 'progress', due: dayOffset(1), hours: 4 }),
    T('t2', { title: 'Meta ads A/B test: video vs carousel', clientId: 'c1', service: 'Ads', assignee: 'vikram', priority: 'High', status: 'todo', due: dayOffset(2) }),
    T('t3', { title: 'December content calendar', clientId: 'c2', service: 'Content & Social', assignee: 'ananya', priority: 'Medium', status: 'review', due: dayOffset(0), hours: 6 }),
    T('t4', { title: 'Café reels — 4 edits from last shoot', clientId: 'c2', service: 'Video', assignee: 'meera', priority: 'Medium', status: 'progress', due: dayOffset(3), hours: 5 }),
    T('t5', { title: 'Fix Core Web Vitals on doctor pages', clientId: 'c3', service: 'Website & SEO', assignee: 'faisal', priority: 'High', status: 'progress', due: dayOffset(-1), hours: 7, createdBy: 'karthik' }),
    T('t6', { title: 'Google Ads — cardiology campaign launch', clientId: 'c3', service: 'Ads', assignee: 'vikram', priority: 'High', status: 'review', due: dayOffset(1), hours: 3, createdBy: 'karthik' }),
    T('t7', { title: 'Lead-quality audit + CPL recovery plan', clientId: 'c4', service: 'Ads', assignee: 'vikram', priority: 'High', status: 'todo', due: dayOffset(0), createdBy: 'karthik' }),
    T('t8', { title: 'Site walkthrough video — Phase 2 towers', clientId: 'c4', service: 'Video', assignee: 'meera', priority: 'Medium', status: 'todo', due: dayOffset(5) }),
    T('t9', { title: 'Festive lookbook design', clientId: 'c5', service: 'Design', assignee: 'rohan', priority: 'Medium', status: 'done', due: dayOffset(-3), hours: 8, approvedBy: 'divya', updDays: 2 }),
    T('t10', { title: 'Instagram captions — week 48', clientId: 'c5', service: 'Content & Social', assignee: 'ananya', priority: 'Low', status: 'todo', due: dayOffset(2) }),
    T('t11', { title: 'Onboarding: brand kit + access collection', clientId: 'c6', service: 'Other', assignee: 'divya', priority: 'High', status: 'progress', due: dayOffset(1), createdBy: 'priya' }),
    T('t12', { title: 'Keyword research — organic staples', clientId: 'c6', service: 'Website & SEO', assignee: 'faisal', priority: 'Medium', status: 'todo', due: dayOffset(4) }),
    T('t13', { title: 'Transformation stories — 3 short videos', clientId: 'c7', service: 'Video', assignee: 'meera', priority: 'Low', status: 'done', due: dayOffset(-5), hours: 6, approvedBy: 'divya', updDays: 4 }),
    T('t14', { title: 'Admissions campaign landing page', clientId: 'c8', service: 'Website & SEO', assignee: 'faisal', priority: 'High', status: 'review', due: dayOffset(-2), hours: 9, createdBy: 'karthik' }),
    T('t15', { title: 'Showroom launch posters', clientId: 'c10', service: 'Design', assignee: 'rohan', priority: 'High', status: 'todo', due: dayOffset(2), createdBy: 'karthik' }),
    T('t16', { title: 'Send Vega Diagnostics revised proposal', clientId: '', service: 'Other', assignee: 'karthik', priority: 'High', status: 'todo', due: dayOffset(0), createdBy: 'karthik' }),
    T('t17', { title: 'Follow up: Spice Route budget approval', clientId: '', service: 'Other', assignee: 'rahul', priority: 'Medium', status: 'todo', due: dayOffset(-1), createdBy: 'karthik' }),
    T('t18', { title: 'Prepare Q4 client health report', clientId: '', service: 'Other', assignee: 'sneha', priority: 'Medium', status: 'progress', due: dayOffset(5), createdBy: 'priya' }),
    T('t19', { title: 'Monthly invoices — November', clientId: '', service: 'Invoice & Admin', assignee: 'priya', priority: 'Medium', status: 'todo', due: dayOffset(3), createdBy: 'arjun' }),
  ];
  const M = (key, user, channel, text, hoursAgo) => ({ key: 'msg:seed' + key, value: { id: 'seed' + key, user, channel, text, ts: now - hoursAgo * 3600000 } });
  const msgs = [
    M('01', 'arjun', 'announcements', 'Welcome to STYL OPS HUB 👋 From today, all sales, client updates and tasks live here. Please sign in every morning.', 50),
    M('02', 'priya', 'general', 'Team — please update task status before 6 PM daily so the client health board stays accurate.', 26),
    M('03', 'karthik', 'sales', 'Vega Diagnostics wants trial pricing. @Arjun can we approve a 3-month intro rate?', 20),
    M('04', 'arjun', 'sales', 'Approved up to 15% for 3 months, @Karthik. Lock the annual renewal in the contract.', 19),
    M('05', 'divya', 'delivery', 'Nimbus Realty is at risk — @Vikram please share the lead-quality audit by tomorrow EOD.', 6),
    M('06', 'vikram', 'delivery', 'On it. Pulling CRM data from their sheet now.', 5.5),
    M('07', 'rahul', 'general', 'Pixel Motors signed! 🚗 Onboarding call fixed for Thursday.', 3),
    M('08', 'sneha', 'general', 'Congrats Rahul 🎉', 2.8),
  ];
  const A = (key, user, text, type, hoursAgo) => ({ key: 'act:seed' + key, value: { id: 'seed' + key, user, text, type, ts: now - hoursAgo * 3600000 } });
  const acts = [
    A('01', 'rahul', 'won deal "Pixel Motors" — ₹1.8L', 'deal', 96),
    A('02', 'karthik', 'converted "Pixel Motors" into a client', 'client', 95),
    A('03', 'divya', 'approved task "Festive lookbook design"', 'task', 48),
    A('04', 'karthik', 'moved "Vega Diagnostics" to Negotiation', 'deal', 30),
    A('05', 'faisal', 'submitted "Admissions campaign landing page" for approval', 'task', 10),
    A('06', 'ananya', 'submitted "December content calendar" for approval', 'task', 4),
  ];
  return [
    ...clients.map(c => ({ key: 'client:' + c.id, value: c })),
    ...deals.map(d => ({ key: 'deal:' + d.id, value: d })),
    ...tasks.map(t => ({ key: 'task:' + t.id, value: t })),
    ...msgs, ...acts,
    { key: 'meta:seeded', value: { ts: now, v: 1 } },
  ];
}
async function ensureSeed() {
  if (!DB.has('meta:v3')) {
    // first run with the real STYL team: clear any older demo store, then seed sample work assigned to real names.
    // Team members that already exist (e.g. the first admin set up in SQL, with their Employee ID) are kept.
    await Promise.all([...DB.keys()].filter(k => !k.startsWith('member:')).map(k => remove(k)));
    await putMany(fullSeed().filter(r => !r.key.startsWith('member:') || !DB.has(r.key)));
  }
  refreshTeam();
  if (me && USER[me.id]) me = USER[me.id];
}
const fullSeed = () => remapSeed([...buildSeed(), ...buildSeedV2(), { key: 'meta:v3', value: { ts: Date.now() } }]);
async function resetDemoData() {
  // keeps sign-in history, presence and any members admins added; everything else goes back to the samples
  const keep = k => k.startsWith('hist:') || k.startsWith('presence:') || k.startsWith('member:');
  const doomed = [...DB.keys()].filter(k => !keep(k));
  await Promise.all(doomed.map(k => remove(k)));
  await putMany(fullSeed().filter(r => !r.key.startsWith('member:') || !DB.has(r.key)));
  refreshTeam();
  logAct('reset the demo data', 'info');
}
function pruneOld() {
  // keep the shared store lean: last 300 messages, 200 activity, 200 sign-in events
  const trim = (prefix, keepN) => {
    const keys = []; DB.forEach((v, k) => { if (k.startsWith(prefix)) keys.push([k, (v && v.ts) || 0]); });
    keys.sort((a, b) => b[1] - a[1]).slice(keepN).forEach(([k]) => remove(k));
  };
  trim('msg:', 300); trim('act:', 200); trim('hist:', 200);
}

/* ================= THEME ================= */
function applyTheme(mode) {
  document.documentElement.setAttribute('data-theme', mode);
  Prefs.set('theme', mode);
  const btn = $('#themeBtn'); if (btn) btn.innerHTML = ic(mode === 'dark' ? 'sun' : 'moon');
  const meta = $('meta[name="theme-color"]'); if (meta) meta.content = mode === 'dark' ? '#0b0c10' : '#f4f5f9';
  const sw = $('#setTheme'); if (sw) sw.classList.toggle('on', mode === 'dark');
}

/* ================= BOOT: SPLASH → LOGIN / SESSION ================= */
async function boot() {
  applyTheme(Prefs.get('theme', 'dark'));
  hydrateIcons();
  $$('.pw-eye').forEach(b => { b.innerHTML = ic('eye'); });
  Prefs.set('session', null);   // old shared-password sessions are no longer valid

  // If an admin deactivates someone or their session ends elsewhere, drop back to the login screen.
  AUTH.onSignedOut = () => { if (me) { stopLoops(); me = null; watch = null; closeAllModals(); showLogin(); toast('You have been signed out', { tone: 'orange' }); } };
  AUTH.onRecovery = () => showAuth('reset');

  const minSplash = new Promise(r => setTimeout(r, 1500));
  let session = null;
  try { session = await AUTH.ready(); } catch (e) { session = null; }
  await minSplash;
  $('#splash').classList.add('out');
  setTimeout(() => { const s = $('#splash'); if (s) s.remove(); }, 500);

  const link = AUTH.linkInfo;
  if (link.error) { showLogin(); return authMsg('loginForm', /expired|invalid/i.test(link.error) ? 'That email link has expired or was already used. Please request a new one.' : link.error); }
  if (session && link.type === 'recovery') return showAuth('reset');
  if (session) {
    // a confirmation link signs the person straight in: treat it like a fresh login
    const fresh = link.type === 'signup' || link.type === 'magiclink' || link.type === 'invite';
    return startSession(fresh);
  }
  showLogin();
}

/* ---------- Auth screens: log in · create account · forgot · set new password ---------- */
const AUTH_PANES = { login: 'loginForm', signup: 'signupForm', forgot: 'forgotForm', reset: 'resetForm', notice: 'noticePane' };
const RX_EMP = /^[A-Z0-9_-]{2,32}$/;
const normEmp = v => String(v || '').trim().toUpperCase();
const pwOk = p => p.length >= 8 && p.length <= 72 && /[A-Za-z]/.test(p) && /[0-9]/.test(p);

function showAuth(name, opts = {}) {
  $('#app').classList.add('hidden');
  $('#greetScreen').classList.add('hidden');
  $('#loginScreen').classList.remove('hidden');
  Object.entries(AUTH_PANES).forEach(([k, id]) => $('#' + id).classList.toggle('hidden', k !== name));
  const pane = $('#' + AUTH_PANES[name]);
  if (pane.tagName === 'FORM' && !opts.keep) pane.reset();
  $$('.login-error', pane).forEach(e => e.classList.remove('show', 'ok'));
  if (name === 'login') { const last = Prefs.get('lastEmp', ''); if (last) $('#loginEmp').value = last; }
  if (name === 'notice') { $('#noticeTitle').textContent = opts.title || 'Check your email'; $('#noticeText').textContent = opts.text || ''; }
  const first = pane.querySelector('input:not([type=checkbox])');
  if (first && window.innerWidth > 600) setTimeout(() => (name === 'login' && first.value ? $('#loginPassword') : first).focus(), 50);
  window.scrollTo(0, 0);
}
function showLogin() { showAuth('login'); }
function authMsg(formId, msg, ok = false) {
  const e = $('#' + formId).querySelector('.login-error');
  e.textContent = msg; e.classList.toggle('ok', ok); e.classList.add('show');
  e.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
const loginError = msg => authMsg('loginForm', msg);
async function busy(form, fn) {
  const btn = form.querySelector('button[type=submit]');
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Please wait…';
  try { await fn(); } finally { btn.disabled = false; btn.textContent = label; }
}

async function attemptLogin(ev) {
  ev.preventDefault();
  const form = ev.currentTarget;
  const emp = normEmp($('#loginEmp').value), pw = $('#loginPassword').value;
  if (!emp || !pw) return loginError('Enter your Employee ID and password.');
  if (!RX_EMP.test(emp)) return loginError('Employee IDs use only letters, numbers, - and _.');
  await busy(form, async () => {
    try {
      await AUTH.login(emp, pw);
      Prefs.set('lastEmp', emp);
      await startSession(true);
    } catch (e) { loginError(e.message); }
  });
}

async function attemptSignup(ev) {
  ev.preventDefault();
  const form = ev.currentTarget;
  const emp = normEmp($('#suEmp').value), email = $('#suEmail').value.trim().toLowerCase();
  const phone = $('#suPhone').value.replace(/[\s()-]/g, ''), pw = $('#suPw').value, pw2 = $('#suPw2').value;
  const err = m => authMsg('signupForm', m);
  if (!RX_EMP.test(emp)) return err('Enter your Employee ID (letters and numbers, e.g. STYL001).');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return err('Enter a valid work email.');
  if (!/^\+?[0-9]{10,15}$/.test(phone)) return err('Enter a valid mobile number (10–15 digits, e.g. +919876543210).');
  if (!pwOk(pw)) return err('Password must be 8+ characters with at least one letter and one number.');
  if (pw !== pw2) return err("The two passwords don't match.");
  if (!$('#suTerms').checked) return err('Please accept the Privacy Policy.');
  await busy(form, async () => {
    try {
      const out = await AUTH.api('signup', { employee_id: emp, email, phone, password: pw, accept_terms: true });
      Prefs.set('lastEmp', emp);
      if (out.session) {
        await AUTH.sb.auth.setSession({ access_token: out.session.access_token, refresh_token: out.session.refresh_token });
        await AUTH.ready();
        return startSession(true);
      }
      if (out.needs_password_link) return showAuth('notice', { title: 'Set your password', text: `You already have a STYL login with this email. We've sent a link to ${out.email_hint} — open it on this device to set your STYL OPS HUB password.` });
      showAuth('notice', { title: 'Confirm your email', text: `Almost done! We've sent a confirmation link to ${out.email_hint}. Open it on this device to finish creating your account. (Check spam if you don't see it.)` });
    } catch (e) { err(e.message); }
  });
}

async function attemptForgot(ev) {
  ev.preventDefault();
  const form = ev.currentTarget;
  const emp = normEmp($('#fgEmp').value);
  if (!RX_EMP.test(emp)) return authMsg('forgotForm', 'Enter your Employee ID.');
  await busy(form, async () => {
    try {
      const out = await AUTH.api('forgot', { employee_id: emp });
      showAuth('notice', { title: 'Check your email', text: (out.message || 'If that Employee ID has an account, we have emailed a reset link.') + ' The link works once and expires in 1 hour.' });
    } catch (e) { authMsg('forgotForm', e.message); }
  });
}

async function attemptReset(ev) {
  ev.preventDefault();
  const form = ev.currentTarget;
  const pw = $('#rsPw').value, pw2 = $('#rsPw2').value;
  if (!pwOk(pw)) return authMsg('resetForm', 'Password must be 8+ characters with at least one letter and one number.');
  if (pw !== pw2) return authMsg('resetForm', "The two passwords don't match.");
  await busy(form, async () => {
    try {
      await AUTH.updatePassword(pw);
      toast('Password saved', { tone: 'green' });
      await startSession(true);
    } catch (e) { authMsg('resetForm', e.message); }
  });
}

/* Signed in with Supabase → load the shared workspace and find which team member this is. */
async function startSession(fresh) {
  let acct = null;
  try { acct = await AUTH.loadAccount(); } catch (e) { acct = null; }
  const deny = async msg => { await AUTH.signOut(); me = null; showLogin(); loginError(msg); };
  if (!acct) return deny("Your login isn't linked to the team yet. If you just signed up, ask an admin to check your Employee ID and email on the Team page.");
  await Store.init();
  try { await pull(); } catch (e) { /* offline: enterApp shows the sync state */ }
  if (Store.mode === 'cloud' && !DB.has('member:' + acct.member_id)) return deny('This account has been deactivated or removed. Please contact an admin.');
  if (!USER[acct.member_id] || USER[acct.member_id].active === false) return deny('This account has been deactivated. Please contact an admin.');
  me = USER[acct.member_id];
  if (fresh) {
    const ts = Date.now();
    put('hist:' + ts + '_' + me.id, { id: ts + '_' + me.id, user: me.id, action: 'login', ts, device: deviceLabel() });
    put('presence:' + me.id, { status: 'online', ts, device: deviceLabel() });
    $('#loginScreen').classList.add('hidden');
    $('#greetText').textContent = `${greeting()}, ${me.name.split(' ')[0]}`;
    $('#greetSub').textContent = `Opening your ${ROLE_LABEL[me.role].toLowerCase()} dashboard…`;
    $('#greetScreen').classList.remove('hidden');
    await new Promise(r => setTimeout(r, 1300));
    $('#greetScreen').classList.add('hidden');
  }
  await enterApp(fresh);
}

async function enterApp(fresh) {
  $('#loginScreen').classList.add('hidden');
  $('#app').classList.remove('hidden');
  let pulled = false;
  try { await pull(); pulled = true; } catch (e) { setSyncState(false); }
  if (pulled) { await ensureSeed(); pruneOld(); }   // never seed on a failed read — it could overwrite real data
  if (!USER[me.id] || USER[me.id].active === false) {
    me = null;
    await AUTH.signOut();
    showLogin();
    return loginError('This account has been deactivated. Please contact an admin.');
  }
  put('presence:' + me.id, { status: 'online', ts: Date.now(), device: deviceLabel() });
  setWatchBaseline();
  $('#meName').textContent = me.name;
  $('#meRole').textContent = `${ROLE_LABEL[me.role]} · ${me.dept}`;
  setupFilters();
  // a fresh sign-in always opens that person's dashboard; a page refresh keeps the current screen
  navigate(fresh ? 'overview' : (viewFromHash() || new URLSearchParams(location.search).get('view') || Prefs.get('lastView', 'overview')), { replace: true });
  updateSyncUI();
  startLoops();
  if (fresh) toast(`Signed in as ${me.name}`, { tone: 'green', body: Store.mode === 'cloud' ? 'Live sync is on — your team sees you online.' : 'Local mode — data stays on this device.' });
}

async function logout() {
  if (!me) return;
  stopLoops();
  const ts = Date.now();
  await Promise.all([
    put('presence:' + me.id, { status: 'offline', ts, device: deviceLabel() }),
    put('hist:' + ts + '_' + me.id, { id: ts + '_' + me.id, user: me.id, action: 'logout', ts, device: deviceLabel() }),
  ]);
  me = null; watch = null;
  closeAllModals();
  await AUTH.signOut();   // also turns off this device's notifications for this account
  DB = new Map(); pending.clear(); resetSync();
  showLogin();
  toast('Signed out', { body: 'Your status is now offline for the team.' });
}

/* ================= LOOPS (poll + heartbeat) ================= */
let pollTimer = null, beatTimer = null, lastRender = 0, isDragging = false;
async function tick() {
  if (!me) return;
  try {
    await flushPending();
    const changed = await pull();
    setSyncState(true);
    if (me.active === false) { toast('Your account was deactivated by an admin', { tone: 'red' }); return logout(); }
    if (changed || Date.now() - lastRender > 30000) renderAll();
    checkNew();
  } catch (e) { setSyncState(false); }
}
function heartbeat() { if (me) put('presence:' + me.id, { status: 'online', ts: Date.now(), device: deviceLabel() }); }
// nothing is polled while the app is in the background (minimised, locked phone): it catches up the moment it is reopened
function startLoops() {
  stopLoops();
  pollTimer = setInterval(() => { if (!document.hidden) tick(); }, CONFIG.pollMs);
  beatTimer = setInterval(() => { if (!document.hidden) heartbeat(); }, CONFIG.heartbeatMs);
}
function stopLoops() { clearInterval(pollTimer); clearInterval(beatTimer); pollTimer = beatTimer = null; }
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) { heartbeat(); tick(); } });
window.addEventListener('pagehide', () => { if (me) Store.set('presence:' + me.id, { status: 'offline', ts: Date.now(), device: deviceLabel() }, { keepalive: true }).catch(() => {}); });
window.addEventListener('pageshow', e => { if (e.persisted && me) heartbeat(); });
if (bc) bc.onmessage = () => { if (me) tick(); };
window.addEventListener('online', () => { Store.init().then(() => { updateSyncUI(); tick(); }); });

let syncOk = true;
function setSyncState(ok) { if (ok !== syncOk) { syncOk = ok; updateSyncUI(); } }
function updateSyncUI() {
  const pillEl = $('#syncPill'), txt = $('#syncText');
  if (!pillEl) return;
  pillEl.classList.toggle('live', Store.mode === 'cloud' && syncOk);
  txt.textContent = Store.mode === 'cloud' ? (syncOk ? 'Live sync · team connected' : 'Reconnecting…') : 'Local mode · this device only';
  const lab = $('#setSyncLabel'), det = $('#setSyncDetail');
  if (Store.mode === 'cloud') {
    lab.textContent = syncOk ? 'Live team sync is on ✓' : 'Sync temporarily unreachable';
    det.textContent = syncOk ? `Sales, clients, tasks, leave, messages and sign-in status sync to every teammate live${Store.backend === 'artifact' ? ' (shared through this Claude link)' : ''}.` : 'Changes are kept on this device and sync automatically when the connection returns.';
  } else {
    lab.textContent = 'Local mode (not shared)';
    det.innerHTML = `The shared sync table isn't available (${esc(Store.lastError || 'unknown')}). Everything works, but only on this device. An admin needs to run <span class="code">supabase/hub_kv.sql</span> once to turn on team-wide sync.`;
  }
}

/* ================= NAVIGATION ================= */
let currentView = 'overview';
const VIEW_META = {
  overview: ['Overview', () => new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })],
  sales: ['Sales', () => 'Pipeline, deals and follow-ups'],
  clients: ['Clients', () => 'Every account, its services and health'],
  tasks: ['Tasks', () => 'Assign, track and approve work'],
  okrs: ['OKRs', () => 'Objectives, key results and check-ins'],
  leave: ['Leave', () => 'Requests, approvals, balances and the team calendar'],
  meetings: ['Meetings', () => 'Client and team meetings — synced to Google Calendar'],
  messages: ['Messages', () => 'Team chat — #general, #sales, #delivery'],
  team: ['Team', () => 'Members, profiles, presence and the sign-in log'],
  settings: ['Settings', () => 'Account, preferences and app install'],
};
/* ---------- History / Back button ----------
   Every screen is a history entry (#/tasks, #/leave ...), so the phone/browser Back button walks back
   through screens. An open dialog or the mobile menu adds ONE extra "overlay" entry: Back closes it
   first. Closing an overlay from the UI quietly consumes that entry, so Back never needs two presses. */
let overlayEntry = false, skipPop = 0;
const hashFor = v => (v === 'settings' ? 'preferences' : v);
const viewFromHash = () => { const h = (location.hash.match(/^#\/?([\w-]+)/) || [])[1]; return h === 'preferences' ? 'settings' : h; };
function hist(method, state, url) { try { history[method](state, '', url); return true; } catch (e) { return false; } }
function ensureOverlayEntry() {
  if (overlayEntry || !me) return;
  if (!hist('pushState', { view: currentView, overlay: true }, location.hash)) return;
  overlayEntry = true;
}
function releaseOverlaySoon() {
  setTimeout(() => {   // deferred so "close one dialog, open the next" keeps the same entry
    if (overlayEntry && !modalStack.length && !$('#sidebar').classList.contains('open')) { overlayEntry = false; skipPop++; history.back(); }
  }, 0);
}
window.addEventListener('popstate', e => {
  if (skipPop) { skipPop--; return; }
  if (!me) return;
  overlayEntry = !!(e.state && e.state.overlay);
  if (modalStack.length) {
    modalStack[modalStack.length - 1](true);
    if (modalStack.length || $('#sidebar').classList.contains('open')) { overlayEntry = false; ensureOverlayEntry(); }
    return;
  }
  if ($('#sidebar').classList.contains('open')) { closeSidebar(true); return; }
  navigate((e.state && e.state.view) || viewFromHash() || 'overview', { fromHistory: true });
});

function navigate(view, opts = {}) {
  if (!VIEW_META[view]) view = 'overview';
  const changed = view !== currentView;
  if (!opts.fromHistory && me) {
    if (overlayEntry) { hist('replaceState', { view }, '#' + hashFor(view)); overlayEntry = false; }
    else if (opts.replace || !history.state) hist('replaceState', { view }, '#' + hashFor(view));
    else if (changed) hist('pushState', { view }, '#' + hashFor(view));
  }
  currentView = view;
  Prefs.set('lastView', view);
  $$('.nav-item, .bn').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  const t = roleTitle(view);
  $('#topTitle').textContent = t[0];
  $('#topSub').textContent = t[1];
  closeSidebar(true);
  if (changed || !opts.fromHistory) window.scrollTo({ top: 0 });
  renderAll(true);
}
function openSidebar() { $('#sidebar').classList.add('open'); $('#scrim').classList.add('show'); ensureOverlayEntry(); }
function closeSidebar(silent) {
  const wasOpen = $('#sidebar').classList.contains('open');
  $('#sidebar').classList.remove('open'); $('#scrim').classList.remove('show');
  if (wasOpen && !silent) releaseOverlaySoon();
}

/* ================= RENDER ================= */
function renderAll(force) {
  if (!me) return;
  if (isDragging && !force) return;
  lastRender = Date.now();
  renderBadges();
  $('#meAv').innerHTML = avatar(me.id, '', true);
  switch (currentView) {
    case 'overview': renderOverview(); break;
    case 'sales': renderSales(); break;
    case 'clients': renderClients(); break;
    case 'tasks': renderTasks(); break;
    case 'okrs': renderOkrs(); break;
    case 'leave': renderLeave(); break;
    case 'meetings': renderMeetings(); break;
    case 'messages': renderChat(force); break;
    case 'team': renderTeam(); break;
    case 'settings': renderSettings(); break;
  }
}
function unreadCount(channel) {
  const read = Prefs.get('read_' + me.id, {});
  return Msgs().filter(m => m.user !== me.id && (!channel || m.channel === channel) && m.ts > (read[m.channel] || 0)).length;
}
function renderBadges() {
  const unread = unreadCount();
  const myOpen = Tasks().filter(t => t.assignee === me.id && (t.status === 'todo' || t.status === 'progress')).length;
  const setCount = (el, n) => { el.textContent = n > 99 ? '99+' : n; el.classList.toggle('show', n > 0); };
  setCount($('#cntMsgs'), unread); setCount($('#bnMsgs'), unread);
  setCount($('#cntTasks'), myOpen); setCount($('#bnTasks'), myOpen);
  $('#bellDot').classList.toggle('hidden', unread === 0);
  document.title = unread ? `(${unread}) STYL OPS HUB` : 'STYL OPS HUB';
  if (navigator.setAppBadge) { (unread ? navigator.setAppBadge(unread) : navigator.clearAppBadge()).catch(() => {}); }
  renderBadgesExtra();
}
/* `act` = extra attributes (data-go / data-preset / data-action) that turn the card into a shortcut */
function kpi(label, value, foot, icon, tone, act = '') {
  return `<div class="card kpi${act ? ' click' : ''}" ${act}><div class="k-top"><span class="k-label">${label}</span><span class="k-ic tone-${tone}">${ic(icon, 'sm')}</span></div><div class="k-val">${value}</div><div class="k-foot">${foot || '&nbsp;'}</div></div>`;
}
const EMPTY_ICONS = { '🎉': 'check', '✅': 'check', '📭': 'clock', '💬': 'chat', '🔍': 'search', '🎯': 'target', '🌴': 'calendar', '🕒': 'clock', '👀': 'users', '📁': 'briefcase' };
const emptyBox = (icon, text) => `<div class="empty"><div class="e-ic">${ic(EMPTY_ICONS[icon] || 'grid')}</div>${text}</div>`;
function dueBadge(due, done) {
  if (!due) return '';
  if (done) return `<span class="due muted">${fmtDate(due)}</span>`;
  const d = daysBetween(due, today());
  if (d < 0) return `<span class="due over">Overdue ${-d}d</span>`;
  if (d === 0) return `<span class="due soon">Due today</span>`;
  if (d === 1) return `<span class="due soon">Tomorrow</span>`;
  return `<span class="due muted">${fmtDate(due)}</span>`;
}
const sumValue = list => list.reduce((a, d) => a + (+d.value || 0), 0);

/* ---------- Overview ---------- */
let ovRange = 'month';
function monthStart(back) { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() - back, 1).getTime(); }
const RANGE_BACK = { month: 0, quarter: 2, year: 11 };
function renderOverview() {
  $('#helloText').textContent = `${greeting()}, ${me.name.split(' ')[0]}`;
  $('#roleBanner').innerHTML = `<span class="role-chip">${ROLE_LABEL[me.role]} dashboard</span><span>${esc(me.title || '')}${me.dept ? ' · ' + esc(me.dept) : ''}</span>`;
  const isAdmin = me.role === 'admin';
  $('#ovAdmin').classList.toggle('hidden', !isAdmin);
  $('#ovRole').classList.toggle('hidden', isAdmin);
  $('#ovRange').classList.toggle('hidden', !isAdmin);
  if (!isAdmin) return renderRoleOverview();
  const deals = Deals(), clients = Clients(), tasks = Tasks();
  const back = RANGE_BACK[ovRange];
  const start = monthStart(back), pstart = monthStart(back * 2 + 1);
  const won = sumValue(deals.filter(d => d.stage === 'won' && d.wonAt >= start));
  const wonPrev = sumValue(deals.filter(d => d.stage === 'won' && d.wonAt >= pstart && d.wonAt < start));
  const delta = wonPrev ? Math.round((won - wonPrev) / wonPrev * 100) : null;
  const open = deals.filter(d => OPEN_STAGES.includes(d.stage));
  const paying = clients.filter(c => ['active', 'onboarding', 'at_risk'].includes(c.status));
  const mrr = paying.reduce((s, c) => s + (+c.monthlyFee || 0), 0);
  const active = clients.filter(c => c.status === 'active').length;
  const atRisk = clients.filter(c => c.status === 'at_risk').length;
  const onboarding = clients.filter(c => c.status === 'onboarding').length;
  const openTasks = tasks.filter(t => t.status !== 'done');
  const overdue = openTasks.filter(t => t.due && t.due < today() && t.status !== 'review').length;
  const online = TEAM.filter(u => presenceOf(u.id).state === 'online').length;
  const rangeLbl = { month: 'this month', quarter: 'last 3 months', year: 'last 12 months' }[ovRange];
  const myOpen = openTasks.filter(t => t.assignee === me.id).length;
  const unread = unreadCount();
  $('#helloSub').textContent = `You have ${myOpen} open task${myOpen === 1 ? '' : 's'} and ${unread} unread message${unread === 1 ? '' : 's'}.`;

  $('#ovKpis').innerHTML = [
    kpi('Revenue won', inrShort(won), delta === null ? rangeLbl : `<span class="${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)}%</span> vs previous`, 'rupee', 'green', presetAttr('sales', { salesMode: 'list', salesStage: 'won' })),
    kpi('Monthly retainers', inrShort(mrr), `${paying.length} paying clients`, 'repeat', 'accent', presetAttr('clients', {})),
    kpi('Open pipeline', inrShort(sumValue(open)), `${open.length} deals in progress`, 'target', 'blue', presetAttr('sales', { salesMode: 'board' })),
    kpi('Active clients', active, `${onboarding} onboarding · ${atRisk ? `<span class="down">${atRisk} at risk</span>` : '0 at risk'}`, 'briefcase', 'teal', presetAttr('clients', { clientStatus: atRisk ? 'at_risk' : 'active' })),
    kpi('Open tasks', openTasks.length, overdue ? `<span class="down">${overdue} overdue</span>` : 'Nothing overdue', 'check', overdue ? 'red' : 'orange', presetAttr('tasks', { taskScope: 'all', taskDue: overdue ? 'overdue' : 'all' })),
    kpi('Team online', `${online}<span class="muted" style="font-size:14px;font-weight:600;">/${TEAM.length}</span>`, 'Live presence', 'users', 'pink', presetAttr('team', { teamFilter: 'online' })),
  ].join('');

  // revenue bars (per month)
  const months = ovRange === 'year' ? 12 : 6;
  const bars = [];
  for (let i = months - 1; i >= 0; i--) {
    const s = monthStart(i), e = monthStart(i - 1);
    bars.push({ label: new Date(s).toLocaleDateString('en-IN', { month: 'short' }), value: sumValue(deals.filter(d => d.stage === 'won' && d.wonAt >= s && d.wonAt < e)), cur: i === 0, back: i });
  }
  const max = Math.max(1, ...bars.map(b => b.value));
  $('#ovRevNote').textContent = `${inrShort(bars.reduce((a, b) => a + b.value, 0))} in ${months} months`;
  $('#ovRevChart').innerHTML = `<div class="vbars ${months > 8 ? 'dense' : ''}">${bars.map(b => `<div class="vbar click ${b.cur ? 'cur' : ''}" data-action="monthWon" data-arg="${b.back}" title="${b.label}: ${inr(b.value)} — click for deals"><span class="bv">${b.value ? inrShort(b.value) : ''}</span><div class="bb" style="height:${Math.max(2, b.value / max * 100)}%"></div></div>`).join('')}</div><div class="vlabels">${bars.map(b => `<span>${b.label}</span>`).join('')}</div>`;

  // pipeline
  const pmax = Math.max(1, ...OPEN_STAGES.map(s => sumValue(deals.filter(d => d.stage === s))));
  const wonAll = deals.filter(d => d.stage === 'won').length, lostAll = deals.filter(d => d.stage === 'lost').length;
  const winRate = wonAll + lostAll ? Math.round(wonAll / (wonAll + lostAll) * 100) : 0;
  $('#ovPipeline').innerHTML = OPEN_STAGES.map(s => {
    const list = deals.filter(d => d.stage === s), v = sumValue(list);
    return `<div class="hbar click" ${presetAttr('sales', { salesMode: 'list', salesStage: s })} title="Show ${STAGE[s].label} deals"><span class="hl">${STAGE[s].label} <b style="color:var(--text)">${list.length}</b></span><div class="ht"><div class="hf" style="width:${v / pmax * 100}%;background:${STAGE[s].color}"></div></div><span class="hv">${inrShort(v)}</span></div>`;
  }).join('') + `<div class="legend" style="margin-top:14px;"><span class="click" ${presetAttr('sales', { salesMode: 'list', salesStage: 'won' })}><i style="background:var(--green)"></i>Won<b>${wonAll}</b></span><span class="click" ${presetAttr('sales', { salesMode: 'list', salesStage: 'lost' })}><i style="background:var(--red)"></i>Lost<b>${lostAll}</b></span><span class="click" ${presetAttr('sales', { salesMode: 'list' })}><i style="background:var(--accent)"></i>Win rate<b>${winRate}%</b></span></div>`;

  // my tasks
  const mine = openTasks.filter(t => t.assignee === me.id).sort((a, b) => (a.due || '9') < (b.due || '9') ? -1 : 1).slice(0, 6);
  $('#ovMyTasks').innerHTML = mine.length ? `<div class="list">${mine.map(t => {
    const c = t.clientId ? clientById(t.clientId) : null;
    return `<div class="row click" data-task="${t.id}"><span class="prio ${t.priority}"></span><div class="grow"><div class="title">${esc(t.title)}</div><div class="sub">${c ? esc(c.name) + ' · ' : ''}${TSTATUS[t.status].label}</div></div>${dueBadge(t.due)}</div>`;
  }).join('')}</div>` : emptyBox('🎉', "You're all caught up — no open tasks.");

  // task health
  const counts = TASK_STATUS.map(s => ({ ...s, n: tasks.filter(t => t.status === s.id).length }));
  const totalT = Math.max(1, tasks.length);
  const toneVar = { muted: 'var(--faint)', blue: 'var(--blue)', orange: 'var(--orange)', green: 'var(--green)' };
  const load = TEAM.map(u => ({ u, n: openTasks.filter(t => t.assignee === u.id).length })).filter(x => x.n).sort((a, b) => b.n - a.n).slice(0, 5);
  const lmax = Math.max(1, ...load.map(x => x.n));
  const dueWeek = openTasks.filter(t => t.due && t.due >= today() && t.due <= dayOffset(7)).length;
  const review = tasks.filter(t => t.status === 'review').length;
  $('#ovTaskHealth').innerHTML = `
    <div class="stack">${counts.map(s => `<span style="width:${s.n / totalT * 100}%;background:${toneVar[s.tone]}" title="${s.label}: ${s.n}"></span>`).join('')}</div>
    <div class="legend">${counts.map(s => `<span class="click" ${presetAttr('tasks', { taskScope: 'all', taskStatus: s.id })}><i style="background:${toneVar[s.tone]}"></i>${s.label}<b>${s.n}</b></span>`).join('')}</div>
    <div class="mini-stats">
      <div class="click" ${presetAttr('tasks', { taskScope: 'all', taskDue: 'overdue' })}><div class="ml">Overdue</div><div class="mv" style="color:${overdue ? 'var(--red)' : 'inherit'}">${overdue}</div></div>
      <div class="click" ${presetAttr('tasks', { taskScope: 'all', taskDue: 'week' })}><div class="ml">Due in 7 days</div><div class="mv">${dueWeek}</div></div>
      <div class="click" ${presetAttr('tasks', { taskScope: 'approval' })}><div class="ml">Awaiting approval</div><div class="mv" style="color:${review ? 'var(--orange)' : 'inherit'}">${review}</div></div>
    </div>
    <div class="muted" style="font-size:12px;font-weight:700;margin:12px 0 2px;">Open work by person</div>
    ${load.map(x => `<div class="hbar click" ${presetAttr('tasks', { taskScope: 'all', taskAssignee: x.u.id })} title="Show ${esc(x.u.name)}'s tasks"><span class="hl" style="display:flex;align-items:center;gap:6px;">${avatar(x.u.id, 'sm')}${esc(x.u.name.split(' ')[0])}</span><div class="ht"><div class="hf" style="width:${x.n / lmax * 100}%;background:${x.u.color}"></div></div><span class="hv">${x.n}</span></div>`).join('') || '<div class="muted" style="font-size:12px;">No open tasks.</div>'}`;

  // activity (merge activity + sign-ins)
  const events = [
    ...Acts().slice(0, 20).map(a => ({ ts: a.ts, user: a.user, text: a.text, ref: a.ref })),
    ...SignIns().slice(0, 10).map(h => ({ ts: h.ts, user: h.user, text: h.action === 'login' ? `signed in · ${h.device || ''}` : 'signed out' })),
  ].sort((a, b) => b.ts - a.ts).slice(0, 9);
  $('#ovActivity').innerHTML = events.length ? `<div class="list">${events.map(e => `<div class="row click" ${e.ref ? `data-ref='${esc(JSON.stringify(e.ref))}'` : `data-member="${esc(e.user)}"`}>${avatar(e.user, 'sm')}<div class="grow"><div class="title" style="font-weight:500;white-space:normal;"><b>${esc(firstName(e.user))}</b> ${esc(e.text)}</div></div><span class="time">${timeAgo(e.ts)}</span></div>`).join('')}</div>` : emptyBox('📭', 'No activity yet.');

  // online
  const rank = { online: 0, away: 1, offline: 2 };
  const sorted = [...TEAM].sort((a, b) => rank[presenceOf(a.id).state] - rank[presenceOf(b.id).state] || (presenceOf(b.id).ts - presenceOf(a.id).ts));
  $('#ovOnline').innerHTML = `<div class="list">${sorted.slice(0, 6).map(u => `<div class="row click" data-member="${u.id}">${avatar(u.id, '', true)}<div class="grow"><div class="title">${esc(u.name)}${u.id === me.id ? ' <span class="muted">(you)</span>' : ''}</div><div class="sub">${awayTag(u.id) || presenceText(u.id)}</div></div>${roleBadge(u)}</div>`).join('')}</div>${sorted.length > 6 ? `<div class="linkish" style="font-size:12px;margin-top:8px;" data-go="team">+ ${sorted.length - 6} more in Team</div>` : ''}`;

  // mini messages
  const gm = Msgs().filter(m => m.channel === 'general').slice(-4);
  $('#ovMsgs').innerHTML = gm.length ? `<div class="list">${gm.map(m => `<div class="row click" data-go="messages">${avatar(m.user, 'sm')}<div class="grow"><div class="sub" style="color:var(--text);white-space:normal;"><b>${esc(firstName(m.user))}</b> ${fmtMsg(m.text)}</div></div><span class="time">${timeAgo(m.ts)}</span></div>`).join('')}</div>` : emptyBox('💬', 'No messages yet — say hello!');
  renderOverviewExtras();   // OKR progress + out of office cards (features.js)
}

/* ---------- Sales ---------- */
let salesMode = 'board';
function filteredDeals() {
  const q = $('#salesSearch').value.trim().toLowerCase(), owner = $('#salesOwner').value || 'all', stage = $('#salesStage').value || 'all';
  const stageOk = d => stage === 'all' || (stage === 'due' ? OPEN_STAGES.includes(d.stage) && d.nextFollowUp && d.nextFollowUp <= today() : stage === 'open' ? OPEN_STAGES.includes(d.stage) : d.stage === stage);
  return visibleDeals().filter(d => (!q || `${d.company} ${d.contact || ''}`.toLowerCase().includes(q)) && (owner === 'all' || (owner === 'mine' ? d.owner === me.id : d.owner === owner)) && stageOk(d));
}
function renderSales() {
  const all = visibleDeals();
  $('#salesOwner').classList.toggle('hidden', me.role === 'employee');
  const open = all.filter(d => OPEN_STAGES.includes(d.stage));
  const wonM = all.filter(d => d.stage === 'won' && d.wonAt >= monthStart(0));
  const won = all.filter(d => d.stage === 'won'), lost = all.filter(d => d.stage === 'lost');
  const winRate = won.length + lost.length ? Math.round(won.length / (won.length + lost.length) * 100) : 0;
  const fuDue = open.filter(d => d.nextFollowUp && d.nextFollowUp <= today()).length;
  $('#salesKpis').innerHTML = [
    kpi('Open pipeline', inrShort(sumValue(open)), `${open.length} open deals`, 'target', 'blue', presetAttr('sales', { salesMode: 'list', salesStage: 'open' })),
    kpi('Won this month', inrShort(sumValue(wonM)), `${wonM.length} deal${wonM.length === 1 ? '' : 's'} closed`, 'award', 'green', 'data-action="monthWon" data-arg="0"'),
    kpi('Win rate', winRate + '%', `${won.length} won · ${lost.length} lost`, 'trend', 'accent', presetAttr('sales', { salesMode: 'list', salesStage: 'won' })),
    kpi('Avg. deal size', inrShort(won.length ? sumValue(won) / won.length : 0), 'Across won deals', 'rupee', 'teal', presetAttr('sales', { salesMode: 'list', salesStage: 'won' })),
    kpi('Follow-ups due', fuDue, fuDue ? '<span class="down">Call today</span>' : 'All on track', 'phone', fuDue ? 'red' : 'orange', presetAttr('sales', { salesMode: 'list', salesStage: 'due' })),
  ].join('');
  const deals = filteredDeals();
  const body = $('#salesBody');
  if (salesMode === 'board') {
    body.innerHTML = `<div class="kanban">${STAGES.map(s => {
      const list = deals.filter(d => d.stage === s.id).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      return `<div class="kcol" data-stage="${s.id}"><div class="kcol-head"><span class="prio" style="background:${s.color}"></span><b>${s.label}</b><span class="n">${list.length}</span></div><div class="kcol-sum">${inr(sumValue(list))}</div><div class="kcards">${list.map(dealCard).join('') || '<div class="muted" style="font-size:12px;text-align:center;padding:14px 0;">No deals here</div>'}</div></div>`;
    }).join('')}</div>`;
    bindKanbanDnD(body);
  } else {
    const order = id => STAGES.findIndex(s => s.id === id);
    const sorted = deals.sort((a, b) => order(a.stage) - order(b.stage) || (b.value - a.value));
    body.innerHTML = `<div class="card" style="padding:6px 12px;">${sorted.length ? `<div class="list">${sorted.map(d => `<div class="row click" data-deal="${d.id}">${avatar(d.owner, 'sm')}<div class="grow"><div class="title">${esc(d.company)}</div><div class="sub">${esc(d.contact || '—')} · ${esc(d.source || '')}</div></div><span class="hide-m">${OPEN_STAGES.includes(d.stage) ? dueBadge(d.nextFollowUp) : ''}</span>${pill(STAGE[d.stage].label, STAGE[d.stage].tone)}<b class="nowrap" style="min-width:64px;text-align:right;">${inrShort(d.value)}</b></div>`).join('')}</div>` : emptyBox('🔍', 'No deals match your filters.')}</div>`;
  }
}
function dealCard(d) {
  let extra = '';
  if (d.stage === 'won') extra = `<span class="due" style="color:var(--green)">Won ${fmtDate(d.wonAt)}</span>`;
  else if (d.stage === 'lost') extra = `<span class="due muted">Lost ${fmtDate(d.lostAt)}</span>`;
  else if (d.nextFollowUp) extra = dueBadge(d.nextFollowUp).replace('Due today', 'Call today');
  return `<div class="deal" draggable="${can.editDeal(d)}" data-deal="${d.id}"><h4>${esc(d.company)}</h4><div class="dsub">${esc(d.contact || '—')}${d.source ? ' · ' + esc(d.source) : ''}</div><div class="dfoot"><span class="dval">${inrShort(d.value)}</span>${extra}${avatar(d.owner, 'sm')}</div></div>`;
}
function bindKanbanDnD(root) {
  let dragId = null;
  root.querySelectorAll('.deal[draggable="true"]').forEach(el => {
    el.addEventListener('dragstart', e => { dragId = el.dataset.deal; isDragging = true; el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', dragId); } catch (x) { /* ignore */ } });
    el.addEventListener('dragend', () => { setTimeout(() => { isDragging = false; }, 50); el.classList.remove('dragging'); root.querySelectorAll('.kcol').forEach(c => c.classList.remove('drop')); });
  });
  root.querySelectorAll('.kcol').forEach(colEl => {
    colEl.addEventListener('dragover', e => { if (!dragId) return; e.preventDefault(); colEl.classList.add('drop'); });
    colEl.addEventListener('dragleave', e => { if (!colEl.contains(e.relatedTarget)) colEl.classList.remove('drop'); });
    colEl.addEventListener('drop', e => { e.preventDefault(); colEl.classList.remove('drop'); isDragging = false; if (dragId) moveDeal(dragId, colEl.dataset.stage); dragId = null; });
  });
}
function moveDeal(id, stage) {
  const d = DB.get('deal:' + id); if (!d || d.stage === stage) return;
  if (!can.editDeal(d)) return toast('You can only move your own deals', { tone: 'orange' });
  const nd = { ...d, stage, updatedAt: Date.now(), updatedBy: me.id };
  if (stage === 'won') nd.wonAt = Date.now();
  if (stage === 'lost') nd.lostAt = Date.now();
  calSync('deal', id, put('deal:' + id, nd));
  logAct(`moved "${d.company}" to ${STAGE[stage].label}${stage === 'won' ? ' — ' + inrShort(d.value) : ''}`, 'deal', { type: 'deal', id });
  toast(`${d.company} → ${STAGE[stage].label}`, { tone: stage === 'won' ? 'green' : stage === 'lost' ? 'red' : 'accent' });
  renderAll(true);
  if (stage === 'won' && !d.clientId && can.manageClients()) setTimeout(() => confirmBox(`🎉 "${d.company}" won!`, 'Create a client record for this account now?', 'Create client', () => convertToClient(nd)), 300);
}

/* ---------- Clients ---------- */
function renderClients() {
  const all = Clients();
  const paying = all.filter(c => ['active', 'onboarding', 'at_risk'].includes(c.status));
  $('#clientKpis').innerHTML = [
    kpi('Active clients', all.filter(c => c.status === 'active').length, `${all.length} total accounts`, 'briefcase', 'green', presetAttr('clients', { clientStatus: 'active' })),
    canSeeMoney() ? kpi('Monthly retainers', inrShort(paying.reduce((a, c) => a + (+c.monthlyFee || 0), 0)), 'Active + onboarding + at risk', 'repeat', 'accent', presetAttr('clients', {})) : kpi('My client tasks', Tasks().filter(t => t.assignee === me.id && t.clientId && t.status !== 'done').length, 'Open, across clients', 'check', 'accent', presetAttr('tasks', { taskScope: 'mine' })),
    kpi('Onboarding', all.filter(c => c.status === 'onboarding').length, 'New accounts', 'clock', 'blue', presetAttr('clients', { clientStatus: 'onboarding' })),
    kpi('At risk', all.filter(c => c.status === 'at_risk').length, 'Needs attention', 'alert', 'orange', presetAttr('clients', { clientStatus: 'at_risk' })),
  ].join('');
  $('#addClientBtn').classList.toggle('hidden', !can.manageClients());
  const q = $('#clientSearch').value.trim().toLowerCase(), st = $('#clientStatus').value || 'all', sv = $('#clientService').value || 'all';
  const order = { at_risk: 0, onboarding: 1, active: 2, paused: 3, churned: 4 };
  const list = all.filter(c => (!q || `${c.name} ${c.city} ${c.industry} ${c.contact}`.toLowerCase().includes(q)) && (st === 'all' || c.status === st) && (sv === 'all' || (c.services || []).includes(sv)))
    .sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));
  const tasks = Tasks();
  $('#clientBody').innerHTML = list.length ? `<div class="client-grid">${list.map(c => {
    const openT = tasks.filter(t => t.clientId === c.id && t.status !== 'done').length;
    const cs = CSTATUS[c.status] || CSTATUS.active;
    return `<div class="card client" data-client="${c.id}"><div class="c-top"><div class="logo tone-${hashTone(c.name)}">${initials(c.name)}</div><div style="flex:1;min-width:0;"><h4>${esc(c.name)}</h4><div class="muted" style="font-size:12px;">${esc(c.industry || '')} · ${esc(c.city || '')}</div></div>${pill(cs.label, cs.tone)}</div>
      <div style="margin-top:12px;">${(c.services || []).map(s => `<span class="tag">${esc(s)}</span>`).join('')}</div>
      <div class="c-meta"><div>${canSeeMoney() ? `<b>${inrShort(c.monthlyFee)}</b>/mo` : esc(c.contact || '')}</div><div>${openT} open task${openT === 1 ? '' : 's'}</div><div style="display:flex;align-items:center;gap:6px;">${avatar(c.manager, 'sm')}<span class="hide-m">${esc(firstName(c.manager))}</span></div></div></div>`;
  }).join('')}</div>` : emptyBox('🔍', 'No clients match your filters.');
}

/* ---------- Tasks ---------- */
let taskScope = 'mine', showAllDone = false;
const needsApproval = t => !isLead(USER[t.assignee]);
function renderTasks() {
  const all = Tasks();
  const mine = all.filter(t => t.assignee === me.id);
  const approvalPool = me.role === 'admin' ? all : me.role === 'manager' ? all.filter(t => can.approve(t)) : mine;
  $('#taskKpis').innerHTML = [
    kpi('My open tasks', mine.filter(t => t.status !== 'done').length, `${mine.filter(t => t.status === 'progress').length} in progress`, 'check', 'accent', presetAttr('tasks', { taskScope: 'mine' })),
    kpi('Due today', mine.filter(t => t.status !== 'done' && t.due === today()).length, 'Assigned to you', 'clock', 'orange', presetAttr('tasks', { taskScope: 'mine', taskDue: 'today' })),
    kpi('Overdue', mine.filter(t => t.status !== 'done' && t.status !== 'review' && t.due && t.due < today()).length, 'Assigned to you', 'alert', 'red', presetAttr('tasks', { taskScope: 'mine', taskDue: 'overdue' })),
    kpi(can.approve() ? 'Awaiting your approval' : 'Waiting for approval', approvalPool.filter(t => t.status === 'review').length, can.approve() ? 'Submitted by the team' : 'Submitted by you', 'shield', 'green', presetAttr('tasks', { taskScope: 'approval' })),
  ].join('');
  if (me.role === 'employee' && (taskScope === 'team' || taskScope === 'all')) taskScope = 'mine';
  if (me.role !== 'manager' && taskScope === 'team') taskScope = 'all';
  $('#scopeTeamBtn').classList.toggle('hidden', me.role !== 'manager');
  $('#scopeAllBtn').classList.toggle('hidden', me.role === 'employee');
  $$('#taskScope button').forEach(b => b.classList.toggle('on', b.dataset.s === taskScope));
  $('#taskAssignee').classList.toggle('hidden', taskScope === 'mine');
  const q = $('#taskSearch').value.trim().toLowerCase(), pr = $('#taskPriority').value || 'all', as = $('#taskAssignee').value || 'all';
  const ts = $('#taskStatus').value || 'all', du = $('#taskDue').value || 'all';
  const teamIds = teamIdsOf(me.id);
  let list = taskScope === 'mine' ? mine : taskScope === 'team' ? all.filter(t => teamIds.includes(t.assignee)) : taskScope === 'approval' ? approvalPool.filter(t => t.status === 'review') : all;
  list = list.filter(t => {
    const c = t.clientId ? clientById(t.clientId) : null;
    return (!q || `${t.title} ${c ? c.name : ''} ${t.service}`.toLowerCase().includes(q)) && (pr === 'all' || t.priority === pr) && (taskScope === 'mine' || as === 'all' || t.assignee === as)
      && (ts === 'all' || t.status === ts) && matchDue(t, du);
  });
  const prRank = { High: 0, Medium: 1, Low: 2 };
  const byDue = (a, b) => (a.due || '9999') < (b.due || '9999') ? -1 : (a.due || '9999') > (b.due || '9999') ? 1 : prRank[a.priority] - prRank[b.priority];
  const groups = ['progress', 'todo', 'review', 'done'].map(s => ({ s, items: s === 'done' ? list.filter(t => t.status === 'done').sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)) : list.filter(t => t.status === s).sort(byDue) }));
  const html = groups.filter(g => g.items.length).map(g => {
    let items = g.items, more = '';
    if (g.s === 'done' && !showAllDone && items.length > 5) { more = `<button class="btn btn-ghost btn-sm" id="showDoneBtn">Show all ${items.length} completed</button>`; items = items.slice(0, 5); }
    return `<div class="task-group"><div class="task-group-head">${pill(TSTATUS[g.s].label, TSTATUS[g.s].tone)}<span>${g.items.length}</span></div>${items.map(taskRow).join('')}${more}</div>`;
  }).join('');
  $('#taskBody').innerHTML = html || emptyBox(taskScope === 'approval' ? '✅' : '🎉', taskScope === 'approval' ? 'Nothing waiting for approval.' : 'No tasks here. Tap “New task” to add one.');
}
function taskRow(t) {
  const c = t.clientId ? clientById(t.clientId) : null;
  const chkCls = { done: 'done', review: 'review', progress: 'prog', todo: '' }[t.status];
  const lbl = nextStepLabel(t);
  return `<div class="task ${t.status === 'done' ? 'is-done' : ''}" data-task="${t.id}">
    <button class="chk ${chkCls}" data-advance="${t.id}" title="${lbl}" aria-label="${lbl}">${t.status === 'done' ? ic('tick', 'sm') : t.status === 'review' ? '<span style="color:var(--orange);font-size:11px;font-weight:800;">!</span>' : ''}</button>
    <div class="t-main"><div class="t-title">${esc(t.title)}</div><div class="t-sub">${c ? `<span>${esc(c.name)}</span>` : ''}<span>${esc(t.service || '')}</span>${t.status === 'review' ? '<span style="color:var(--orange);font-weight:700;">Awaiting approval</span>' : ''}${t.approvedBy && t.status === 'done' ? `<span>Approved by ${esc(firstName(t.approvedBy))}</span>` : ''}${t.assignee !== me.id ? `<span>· ${esc(firstName(t.assignee))}</span>` : ''}</div></div>
    <div class="t-side">${dueBadge(t.due, t.status === 'done')}<span class="prio ${t.priority}" title="${t.priority} priority"></span>${avatar(t.assignee, 'sm')}</div></div>`;
}
function nextStepLabel(t) {
  if (t.status === 'todo') return 'Start task';
  if (t.status === 'progress') return needsApproval(t) ? 'Submit for approval' : 'Mark done';
  if (t.status === 'review') return can.approve(t) ? 'Approve' : 'Waiting for approval';
  return 'Completed';
}
function advanceTask(id) {
  const t = DB.get('task:' + id); if (!t) return;
  if (!can.editTask(t) && !(t.status === 'review' && can.approve(t))) return toast('You can only update your own tasks', { tone: 'orange' });
  let status; const patch = {};
  if (t.status === 'todo') { status = 'progress'; patch.startedAt = Date.now(); }
  else if (t.status === 'progress') {
    if (needsApproval(t)) { status = 'review'; patch.submittedAt = Date.now(); }
    else { status = 'done'; patch.approvedBy = me.id; patch.approvedAt = Date.now(); }
  } else if (t.status === 'review') {
    if (!can.approve(t)) return toast(`Waiting for ${approverName(t)} to approve`, { tone: 'orange' });
    status = 'done'; patch.approvedBy = me.id; patch.approvedAt = Date.now();
  } else return openTask(id);
  saveTaskStatus(t, status, patch);
}
function saveTaskStatus(t, status, patch = {}) {
  put('task:' + t.id, { ...t, ...patch, status, updatedAt: Date.now(), updatedBy: me.id });
  const verb = { progress: t.status === 'review' ? 'Sent back' : 'Started', review: 'Submitted for approval', done: t.status === 'review' ? 'Approved' : 'Completed', todo: 'Reopened' }[status];
  if (t.status === 'review' && t.assignee !== me.id && (status === 'done' || status === 'progress')) {
    AUTH.relay('approval', [t.assignee], status === 'done' ? 'Your task was approved ✅' : 'Your task was sent back', t.title, '/#/tasks');
  }
  logAct(`${verb.toLowerCase()} task "${t.title}"`, 'task', { type: 'task', id: t.id });
  toast(`${verb}: ${t.title}`, { tone: status === 'done' ? 'green' : status === 'review' ? 'orange' : 'blue' });
  renderAll(true);
}

/* ---------- Messages ---------- */
let chatChannel = 'general', chatSig = '';
function fmtMsg(text) {
  return esc(text).replace(/@([A-Za-z]+)/g, (m, n) => TEAM.some(u => u.name.split(' ')[0].toLowerCase() === n.toLowerCase()) ? `<span class="mention">${m}</span>` : m);
}
function renderChat(force) {
  $('#chanBar').innerHTML = CHANNELS.map(c => { const n = c.id === chatChannel ? 0 : unreadCount(c.id); return `<button class="chan ${c.id === chatChannel ? 'on' : ''}" data-chan="${c.id}">${esc(c.label)}${n ? ` <span class="pill tone-red" style="padding:0 6px;margin-left:4px;">${n}</span>` : ''}</button>`; }).join('');
  const msgs = Msgs().filter(m => (m.channel || 'general') === chatChannel).slice(-200);
  const sig = chatChannel + '|' + msgs.length + '|' + (msgs.length ? msgs[msgs.length - 1].id : '');
  const input = $('#chatInput');
  const canPost = chatChannel !== 'announcements' || can.announce();
  input.disabled = !canPost;
  input.placeholder = canPost ? `Message ${CHANNELS.find(c => c.id === chatChannel).label} — use @name to mention` : 'Only admins and managers can post announcements';
  const read = Prefs.get('read_' + me.id, {}); read[chatChannel] = Date.now(); Prefs.set('read_' + me.id, read);
  renderBadges();
  if (sig === chatSig && !force) return;
  const body = $('#chatBody');
  const nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 120;
  const channelChanged = sig.split('|')[0] !== chatSig.split('|')[0];
  let lastDay = '', html = '';
  msgs.forEach(m => {
    const day = new Date(m.ts).toDateString();
    if (day !== lastDay) { lastDay = day; const lbl = day === new Date().toDateString() ? 'Today' : day === new Date(Date.now() - DAY).toDateString() ? 'Yesterday' : fmtDateLong(m.ts); html += `<div class="day-sep">${lbl}</div>`; }
    const mine = m.user === me.id;
    html += `<div class="msg ${mine ? 'me' : ''}">${mine ? '' : avatar(m.user, 'sm')}<div><div class="who">${mine ? 'You' : esc(uname(m.user))} · ${fmtTime(m.ts)}</div><div class="bubble">${fmtMsg(m.text)}</div></div></div>`;
  });
  body.innerHTML = html || emptyBox('💬', 'No messages in this channel yet. Start the conversation!');
  if (nearBottom || force || channelChanged) body.scrollTop = body.scrollHeight;
  chatSig = sig;
}
function sendMessage(text, channel) {
  text = text.trim(); if (!text) return false;
  if (channel === 'announcements' && !can.announce()) { toast('Only admins and managers can post announcements', { tone: 'orange' }); return false; }
  const ts = Date.now(), id = uid();
  put('msg:' + ts + '_' + id, { id, user: me.id, channel, text: text.slice(0, 1000), ts });
  if (watch) watch.msgTs = Math.max(watch.msgTs, ts);
  // phone notifications: announcements go to everyone, @mentions to the people mentioned
  const chLabel = (CHANNELS.find(c => c.id === channel) || { label: '' }).label;
  if (channel === 'announcements') AUTH.relay('announcement', ['*'], '📣 New announcement', text.slice(0, 160), '/#/messages');
  else {
    const named = new Set((text.match(/@([A-Za-z]+)/g) || []).map(m => m.slice(1).toLowerCase()));
    const to = TEAM.filter(u => u.id !== me.id && named.has(u.name.split(' ')[0].toLowerCase())).map(u => u.id);
    if (to.length) AUTH.relay('mention', to, `You were mentioned in ${chLabel}`, text.slice(0, 160), '/#/messages');
  }
  const read = Prefs.get('read_' + me.id, {}); read[channel] = ts; Prefs.set('read_' + me.id, read);
  return true;
}

/* ---------- Team ---------- */
/* renderTeam() lives in features.js (members, profiles, add/edit member). */

/* ---------- Settings ---------- */
function renderSettings() {
  if (typeof renderCalendarSetting === 'function') renderCalendarSetting();
  renderAccess();
  $('#setName').textContent = `${me.name} — ${me.title}`;
  $('#setRole').innerHTML = roleBadge(me);
  $('#setDept').textContent = me.dept;
  $('#setEmp').textContent = (AUTH.account && AUTH.account.employee_id) || '—';
  $('#setEmail').textContent = (AUTH.user && AUTH.user.email) || '—';
  $('#setTheme').classList.toggle('on', document.documentElement.getAttribute('data-theme') === 'dark');
  AUTH.pushState().then(s => {
    $('#setNotify').classList.toggle('on', s === 'on');
    $('#setTestRow').classList.toggle('hidden', s !== 'on');
  }).catch(() => {});
  $('#setSound').classList.toggle('on', Prefs.get('sound', true));
  $('#setLink').textContent = location.origin;
  $('#adminResetRow').classList.toggle('hidden', !can.reset());
  updateSyncUI();
}

function openChangePassword() {
  openModal({
    title: 'Change password',
    body: `<div class="form-grid one">
      <div class="field"><label>Current password</label><input class="input" type="password" name="cur" autocomplete="current-password" maxlength="72"></div>
      <div class="field"><label>New password</label><input class="input" type="password" name="pw" autocomplete="new-password" maxlength="72"><p class="pw-rules">8+ characters, with at least one letter and one number.</p></div>
      <div class="field"><label>Confirm new password</label><input class="input" type="password" name="pw2" autocomplete="new-password" maxlength="72"></div>
    </div>`,
    foot: '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>Change password</button>',
    onMount: (w, close) => {
      const btn = w.querySelector('[data-save]');
      btn.addEventListener('click', async () => {
        const cur = w.querySelector('[name=cur]').value, pw = w.querySelector('[name=pw]').value, pw2 = w.querySelector('[name=pw2]').value;
        if (!cur) return toast('Enter your current password', { tone: 'red' });
        if (!pwOk(pw)) return toast('New password needs 8+ characters with a letter and a number', { tone: 'red' });
        if (pw !== pw2) return toast("The new passwords don't match", { tone: 'red' });
        btn.disabled = true; btn.textContent = 'Saving…';
        try { await AUTH.changePassword(cur, pw); close(); toast('Password changed', { tone: 'green', body: 'Use the new password next time you sign in.' }); }
        catch (e) { toast(e.message, { tone: 'red' }); }
        finally { btn.disabled = false; btn.textContent = 'Change password'; }
      });
    },
  });
}

function openDeleteAccount() {
  openModal({
    title: 'Delete my account',
    body: `<p style="margin:0 0 12px;line-height:1.55;">This permanently deletes your STYL OPS HUB login, your mobile number and this device's notifications. Tasks, deals and messages you created stay in the team workspace because they belong to the company.</p>
      <p style="margin:0 0 14px;line-height:1.55;" class="muted">Your admin can add you again later, and you can then create a new account with your Employee ID.</p>
      <div class="field"><label>Enter your password to confirm</label><input class="input" type="password" name="pw" autocomplete="current-password" maxlength="72"></div>`,
    foot: '<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-danger" data-del>Delete account</button>',
    onMount: (w, close) => {
      const btn = w.querySelector('[data-del]');
      btn.addEventListener('click', async () => {
        const pw = w.querySelector('[name=pw]').value;
        if (!pw) return toast('Enter your password', { tone: 'red' });
        btn.disabled = true; btn.textContent = 'Deleting…';
        try {
          await AUTH.disablePush().catch(() => {});
          await AUTH.api('delete-account', { password: pw }, { auth: true });
          close();
          stopLoops(); me = null; watch = null; closeAllModals();
          await AUTH.signOut();
          DB = new Map(); pending.clear(); resetSync();
          Prefs.set('lastEmp', '');
          showAuth('notice', { title: 'Account deleted', text: 'Your login has been deleted. Thank you for using STYL OPS HUB.' });
        } catch (e) { toast(e.message, { tone: 'red' }); btn.disabled = false; btn.textContent = 'Delete account'; }
      });
    },
  });
}

/* ================= MODALS ================= */
const modalStack = [];
function openModal({ title, body, foot, onMount }) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn" data-close aria-label="Close">${ic('x')}</button></div><div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div>`;
  const close = fromHistory => {
    if (!wrap.isConnected) return;
    wrap.remove(); const i = modalStack.indexOf(close); if (i > -1) modalStack.splice(i, 1);
    if (fromHistory !== true) releaseOverlaySoon();
  };
  wrap.addEventListener('mousedown', e => { if (e.target === wrap) close(); });
  wrap.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
  $('#modalRoot').appendChild(wrap);
  modalStack.push(close);
  ensureOverlayEntry();
  if (onMount) onMount(wrap, () => close());
  const first = wrap.querySelector('.modal-body input:not([type=hidden]):not([disabled]), .modal-body textarea:not([disabled])');
  if (first && window.innerWidth > 600) setTimeout(() => first.focus(), 60);
  return close;
}
function closeAllModals() { while (modalStack.length) modalStack[modalStack.length - 1](); }
function confirmBox(title, text, okLabel, onOk, danger) {
  openModal({
    title, body: `<p class="muted" style="margin:0 0 8px;">${esc(text)}</p>`,
    foot: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${esc(okLabel)}</button>`,
    onMount: (w, close) => w.querySelector('[data-ok]').addEventListener('click', () => { close(); onOk(); }),
  });
}
const optList = (items, selected) => items.map(i => { const v = typeof i === 'string' ? i : i.v, l = typeof i === 'string' ? i : i.l; return `<option value="${esc(v)}" ${String(v) === String(selected ?? '') ? 'selected' : ''}>${esc(l)}</option>`; }).join('');
const teamOpts = sel => optList(TEAM.map(u => ({ v: u.id, l: `${u.name} (${ROLE_LABEL[u.role]})` })), sel);
const chipsHtml = (name, all, sel, dis) => `<div class="chips">${all.map(s => `<label class="chip-check ${(sel || []).includes(s) ? 'on' : ''}"><input type="checkbox" name="${name}" value="${esc(s)}" ${(sel || []).includes(s) ? 'checked' : ''} ${dis ? 'disabled' : ''}>${esc(s)}</label>`).join('')}</div>`;
const field = (label, inner, full) => `<div class="field ${full ? 'full' : ''}"><label>${label}</label>${inner}</div>`;
function formVals(w) {
  const o = {};
  w.querySelectorAll('[name]').forEach(el => {
    if (el.type === 'checkbox') { o[el.name] = o[el.name] || []; if (el.checked) o[el.name].push(el.value); }
    else o[el.name] = el.value.trim();
  });
  w.querySelectorAll('.stage-steps').forEach(s => { const on = s.querySelector('button.on'); o[s.dataset.name] = on ? on.dataset.v : ''; });
  return o;
}

/* ---------- Deal modal ---------- */
function openDeal(id) {
  const d = id ? DB.get('deal:' + id) : null;
  if (id && !d) return;
  const editable = !d || can.editDeal(d);
  const dis = editable ? '' : 'disabled';
  const v = d || { stage: 'lead', owner: me.id, source: 'Referral', services: [], nextFollowUp: dayOffset(2) };
  const linked = d && d.clientId ? clientById(d.clientId) : null;
  const body = `
    <div class="stage-steps" data-name="stage">${STAGES.map(s => `<button type="button" data-v="${s.id}" class="${v.stage === s.id ? 'on' : ''}" ${dis}>${s.label}</button>`).join('')}</div>
    <div class="form-grid">
      ${field('Company *', `<input class="input" name="company" value="${esc(v.company || '')}" placeholder="e.g. Lotus Interiors" ${dis}>`, true)}
      ${field('Contact person', `<input class="input" name="contact" value="${esc(v.contact || '')}" ${dis}>`)}
      ${field('Phone', `<input class="input" name="phone" type="tel" value="${esc(v.phone || '')}" ${dis}>`)}
      ${field('Deal value (₹)', `<input class="input" name="value" type="number" min="0" step="1000" value="${esc(v.value || '')}" ${dis}>`)}
      ${field('Next follow-up call', `<div style="display:flex;gap:6px;"><input class="input" name="nextFollowUp" type="date" value="${esc(v.nextFollowUp || '')}" ${dis}><input class="input" name="followUpTime" type="time" value="${esc(v.followUpTime || '')}" title="Time (optional)" style="max-width:120px;" ${dis}></div>`)}
      ${field('Owner', `<select class="select" name="owner" ${editable && isLead(me) ? '' : 'disabled'}>${teamOpts(v.owner)}</select>`)}
      ${field('Source', `<select class="select" name="source" ${dis}>${optList(SOURCES, v.source)}</select>`)}
      ${field('Services interested in', chipsHtml('services', SERVICES, v.services, !editable), true)}
      ${field('Notes', `<textarea class="textarea" name="notes" placeholder="Last conversation, objections, next step…" ${dis}>${esc(v.notes || '')}</textarea>`, true)}
    </div>
    ${d ? `<p class="muted" style="font-size:12px;margin:0 0 6px;">Created ${fmtDateLong(d.createdAt)} by ${esc(uname(d.createdBy))}${linked ? ` · Client: <a href="#" data-client="${d.clientId}" style="color:var(--accent)">${esc(linked.name)}</a>` : ''}</p>` : ''}`;
  const showConvert = d && d.stage === 'won' && !d.clientId && can.manageClients();
  const foot = `${d && can.deleteDeal() ? '<button class="btn btn-danger left" data-del>Delete</button>' : ''}${showConvert ? '<button class="btn btn-success" data-convert>Create client</button>' : ''}<button class="btn btn-ghost" data-close>${editable ? 'Cancel' : 'Close'}</button>${editable ? `<button class="btn btn-primary" data-save>${d ? 'Save changes' : 'Add deal'}</button>` : ''}`;
  openModal({
    title: d ? d.company : 'New deal', body, foot,
    onMount: (w, close) => {
      w.addEventListener('click', e => { if (e.target.closest('[data-client]')) close(); });
      const save = w.querySelector('[data-save]');
      if (save) save.addEventListener('click', () => {
        const f = formVals(w);
        if (!f.company) { w.querySelector('[name=company]').classList.add('err'); return toast('Company name is required', { tone: 'red' }); }
        const ts = Date.now();
        const nd = { ...(d || { id: uid(), createdAt: ts, createdBy: me.id }), company: f.company, contact: f.contact, phone: f.phone, value: Number(f.value) || 0, nextFollowUp: f.nextFollowUp, followUpTime: /^\d{2}:\d{2}$/.test(f.followUpTime || '') && f.nextFollowUp ? f.followUpTime : '', owner: f.owner || (d ? d.owner : me.id), source: f.source, services: f.services || [], notes: f.notes, stage: f.stage || 'lead', updatedAt: ts, updatedBy: me.id };
        const becameWon = nd.stage === 'won' && (!d || d.stage !== 'won');
        if (becameWon) nd.wonAt = ts;
        if (nd.stage === 'lost' && (!d || d.stage !== 'lost')) nd.lostAt = ts;
        calSync('deal', nd.id, put('deal:' + nd.id, nd));
        logAct(d ? (d.stage !== nd.stage ? `moved "${nd.company}" to ${STAGE[nd.stage].label}` : `updated deal "${nd.company}"`) : `added deal "${nd.company}" — ${inrShort(nd.value)}`, 'deal', { type: 'deal', id: nd.id });
        toast(d ? 'Deal saved' : 'Deal added', { tone: 'green', body: nd.company });
        close(); renderAll(true);
        if (becameWon && !nd.clientId && can.manageClients()) setTimeout(() => confirmBox(`🎉 "${nd.company}" won!`, 'Create a client record for this account now?', 'Create client', () => convertToClient(nd)), 250);
      });
      const del = w.querySelector('[data-del]');
      if (del) del.addEventListener('click', () => confirmBox('Delete deal?', `"${d.company}" will be removed for everyone.`, 'Delete', () => { calSync('deal', d.id, remove('deal:' + d.id)); logAct(`deleted deal "${d.company}"`, 'deal'); close(); toast('Deal deleted', { tone: 'red' }); renderAll(true); }, true));
      const conv = w.querySelector('[data-convert]');
      if (conv) conv.addEventListener('click', () => { close(); convertToClient(d); });
    },
  });
}
function convertToClient(d) {
  openClientForm(null, { name: d.company.replace(/\s+—.*$/, ''), contact: d.contact, phone: d.phone, services: d.services, monthlyFee: Math.round((+d.value || 0) / 3 / 1000) * 1000, status: 'onboarding', manager: isLead(me) ? me.id : 'divya', notes: d.notes, _fromDeal: d.id });
}

/* ---------- Client modals ---------- */
function openClient(id) {
  const c = clientById(id); if (!c) return;
  const open = Tasks().filter(t => t.clientId === id && t.status !== 'done');
  const deals = Deals().filter(d => d.clientId === id);
  const cs = CSTATUS[c.status] || CSTATUS.active;
  const body = `
    <div style="display:flex;gap:12px;align-items:center;margin-bottom:12px;"><div class="logo tone-${hashTone(c.name)}">${initials(c.name)}</div><div style="flex:1;min-width:0;"><div style="font-weight:700;">${esc(c.industry || '')}</div><div class="muted" style="font-size:12.5px;">${esc(c.city || '')} · Client since ${fmtDateLong(c.since)}</div></div>${pill(cs.label, cs.tone)}</div>
    <div class="detail-grid">
      <div><div class="dl">Contact</div><div class="dv">${esc(c.contact || '—')}</div></div>
      <div><div class="dl">Phone</div><div class="dv">${c.phone ? `<a href="tel:${esc(c.phone.replace(/\s/g, ''))}" style="color:var(--accent)">${esc(c.phone)}</a>` : '—'}</div></div>
      <div><div class="dl">Email</div><div class="dv">${c.email ? `<a href="mailto:${esc(c.email)}" style="color:var(--accent)">${esc(c.email)}</a>` : '—'}</div></div>
      <div><div class="dl">Account manager</div><div class="dv" style="display:flex;align-items:center;gap:6px;">${avatar(c.manager, 'sm')}${esc(uname(c.manager))}</div></div>
      ${canSeeMoney() ? `<div><div class="dl">Monthly retainer</div><div class="dv">${inr(c.monthlyFee)}</div></div>
      <div><div class="dl">Ads budget / month</div><div class="dv">${c.adsBudget ? inr(c.adsBudget) : '—'}</div></div>` : ''}
    </div>
    <div class="dl">Services</div>
    <div style="margin:6px 0 14px;">${(c.services || []).map(s => `<span class="tag">${esc(s)}</span>`).join('') || '<span class="muted">—</span>'}</div>
    ${c.notes ? `<div class="card" style="background:var(--card-2);padding:12px;margin-bottom:14px;font-size:13px;">${esc(c.notes)}</div>` : ''}
    <div class="card-head" style="margin:6px 0 4px;"><h3>Open tasks (${open.length})</h3><button class="btn btn-ghost btn-xs" data-newtask>+ Add task</button></div>
    <div class="list">${open.map(t => `<div class="row click" data-task="${t.id}"><span class="prio ${t.priority}"></span><div class="grow"><div class="title">${esc(t.title)}</div><div class="sub">${esc(uname(t.assignee))} · ${TSTATUS[t.status].label}</div></div>${dueBadge(t.due)}</div>`).join('') || '<div class="muted" style="font-size:12.5px;padding:8px 0;">No open tasks.</div>'}</div>
    ${deals.length ? `<div class="card-head" style="margin:14px 0 4px;"><h3>Deals</h3></div><div class="list">${deals.map(d => `<div class="row click" data-deal="${d.id}"><div class="grow"><div class="title">${esc(d.company)}</div><div class="sub">${STAGE[d.stage].label} · ${esc(uname(d.owner))}</div></div><b>${inrShort(d.value)}</b></div>`).join('')}</div>` : ''}`;
  const foot = `${can.deleteClient() ? '<button class="btn btn-danger left" data-del>Delete</button>' : ''}<button class="btn btn-ghost" data-close>Close</button>${can.manageClients() ? '<button class="btn btn-primary" data-edit>Edit client</button>' : ''}`;
  openModal({
    title: c.name, body, foot,
    onMount: (w, close) => {
      w.addEventListener('click', e => { if (e.target.closest('[data-task],[data-deal]')) close(); });
      w.querySelector('[data-newtask]').addEventListener('click', () => { close(); openTask(null, { clientId: c.id }); });
      const ed = w.querySelector('[data-edit]'); if (ed) ed.addEventListener('click', () => { close(); openClientForm(c.id); });
      const del = w.querySelector('[data-del]'); if (del) del.addEventListener('click', () => confirmBox('Delete client?', `"${c.name}" will be removed for everyone. Linked tasks stay but lose the client link.`, 'Delete', () => { remove('client:' + c.id); logAct(`deleted client "${c.name}"`, 'client'); close(); toast('Client deleted', { tone: 'red' }); renderAll(true); }, true));
    },
  });
}
function openClientForm(id, prefill) {
  if (!can.manageClients()) return toast('Only admins and managers can edit clients', { tone: 'orange' });
  const c = id ? clientById(id) : null;
  const v = c || { status: 'onboarding', manager: me.id, services: [], since: today(), ...(prefill || {}) };
  const body = `<div class="form-grid">
    ${field('Client name *', `<input class="input" name="name" value="${esc(v.name || '')}">`, true)}
    ${field('Industry', `<input class="input" name="industry" value="${esc(v.industry || '')}" placeholder="e.g. Healthcare">`)}
    ${field('City', `<input class="input" name="city" value="${esc(v.city || '')}">`)}
    ${field('Contact person', `<input class="input" name="contact" value="${esc(v.contact || '')}">`)}
    ${field('Phone', `<input class="input" name="phone" type="tel" value="${esc(v.phone || '')}">`)}
    ${field('Email', `<input class="input" name="email" type="email" value="${esc(v.email || '')}">`)}
    ${field('Status', `<select class="select" name="status">${optList(CLIENT_STATUS.map(s => ({ v: s.id, l: s.label })), v.status)}</select>`)}
    ${field('Monthly retainer (₹)', `<input class="input" name="monthlyFee" type="number" min="0" step="1000" value="${esc(v.monthlyFee || '')}">`)}
    ${field('Ads budget / month (₹)', `<input class="input" name="adsBudget" type="number" min="0" step="1000" value="${esc(v.adsBudget || '')}">`)}
    ${field('Account manager', `<select class="select" name="manager">${teamOpts(v.manager)}</select>`)}
    ${field('Client since', `<input class="input" name="since" type="date" value="${esc(v.since || '')}">`)}
    ${field('Services', chipsHtml('services', SERVICES, v.services), true)}
    ${field('Notes', `<textarea class="textarea" name="notes">${esc(v.notes || '')}</textarea>`, true)}
  </div>`;
  openModal({
    title: c ? 'Edit client' : 'New client', body,
    foot: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>${c ? 'Save changes' : 'Add client'}</button>`,
    onMount: (w, close) => w.querySelector('[data-save]').addEventListener('click', () => {
      const f = formVals(w);
      if (!f.name) { w.querySelector('[name=name]').classList.add('err'); return toast('Client name is required', { tone: 'red' }); }
      const ts = Date.now();
      const nc = { ...(c || { id: uid(), createdAt: ts, createdBy: me.id }), name: f.name, industry: f.industry, city: f.city, contact: f.contact, phone: f.phone, email: f.email, status: f.status, monthlyFee: Number(f.monthlyFee) || 0, adsBudget: Number(f.adsBudget) || 0, manager: f.manager, since: f.since, services: f.services || [], notes: f.notes, updatedAt: ts, updatedBy: me.id };
      put('client:' + nc.id, nc);
      if (prefill && prefill._fromDeal) {
        const d = DB.get('deal:' + prefill._fromDeal);
        if (d) put('deal:' + d.id, { ...d, clientId: nc.id, updatedAt: ts, updatedBy: me.id });
        logAct(`converted "${nc.name}" into a client`, 'client', { type: 'client', id: nc.id });
      } else logAct(c ? `updated client "${nc.name}"` : `added client "${nc.name}"`, 'client', { type: 'client', id: nc.id });
      toast(c ? 'Client saved' : 'Client added', { tone: 'green', body: nc.name });
      close(); renderAll(true);
    }),
  });
}

/* ---------- Task modal ---------- */
function openTask(id, prefill) {
  const t = id ? DB.get('task:' + id) : null;
  if (id && !t) return;
  const editable = !t || can.editTask(t);
  const v = t || { status: 'todo', priority: 'Medium', assignee: me.id, service: 'Other', due: dayOffset(2), ...(prefill || {}) };
  const clients = Clients().sort((a, b) => a.name.localeCompare(b.name));
  const dis = editable ? '' : 'disabled';
  const body = `
    <div class="stage-steps" data-name="status">${TASK_STATUS.map(s => `<button type="button" data-v="${s.id}" class="${v.status === s.id ? 'on' : ''}" ${dis}>${s.label}</button>`).join('')}</div>
    <div class="form-grid">
      ${field('Task *', `<input class="input" name="title" value="${esc(v.title || '')}" placeholder="What needs to be done?" ${dis}>`, true)}
      ${field('Client', `<select class="select" name="clientId" ${dis}><option value="">— Internal / no client —</option>${optList(clients.map(c => ({ v: c.id, l: c.name })), v.clientId)}</select>`)}
      ${field('Service', `<select class="select" name="service" ${dis}>${optList([...SERVICES, 'Invoice & Admin', 'Other'], v.service)}</select>`)}
      ${field('Assign to', `<select class="select" name="assignee" ${dis}>${teamOpts(v.assignee)}</select>`)}
      ${field('Priority', `<select class="select" name="priority" ${dis}>${optList(PRIORITIES, v.priority)}</select>`)}
      ${field('Due date', `<input class="input" type="date" name="due" value="${esc(v.due || '')}" ${dis}>`)}
      ${field('Hours logged', `<input class="input" type="number" min="0" step="0.5" name="hours" value="${esc(v.hours || 0)}" ${dis}>`)}
      ${field('Notes', `<textarea class="textarea" name="notes" placeholder="Brief, links, feedback…" ${dis}>${esc(v.notes || '')}</textarea>`, true)}
    </div>
    ${t ? `<p class="muted" style="font-size:12px;margin:0 0 6px;">Created ${fmtDateLong(t.createdAt)} by ${esc(uname(t.createdBy))}${t.approvedBy && t.status === 'done' ? ` · Approved by ${esc(uname(t.approvedBy))}` : ''}${needsApproval(v) && t.status !== 'done' ? ' · Needs manager approval to close' : ''}</p>` : ''}`;
  const approveBtns = t && t.status === 'review' && can.approve(t) ? '<button class="btn btn-warn" data-sendback>Send back</button><button class="btn btn-success" data-approve>Approve</button>' : '';
  const foot = `${t && can.deleteTask(t) ? '<button class="btn btn-danger left" data-del>Delete</button>' : ''}${approveBtns}<button class="btn btn-ghost" data-close>${editable ? 'Cancel' : 'Close'}</button>${editable ? `<button class="btn btn-primary" data-save>${t ? 'Save' : 'Create task'}</button>` : ''}`;
  openModal({
    title: t ? 'Task details' : 'New task', body, foot,
    onMount: (w, close) => {
      const save = w.querySelector('[data-save]');
      if (save) save.addEventListener('click', () => {
        const f = formVals(w);
        if (!f.title) { w.querySelector('[name=title]').classList.add('err'); return toast('Task title is required', { tone: 'red' }); }
        const ts = Date.now();
        let status = f.status || 'todo';
        const nt = { ...(t || { id: uid(), createdAt: ts, createdBy: me.id }), title: f.title, clientId: f.clientId, service: f.service, assignee: f.assignee || me.id, priority: f.priority, due: f.due, hours: Number(f.hours) || 0, notes: f.notes, updatedAt: ts, updatedBy: me.id };
        if (status === 'done' && (!t || t.status !== 'done')) {
          if (needsApproval(nt) && !can.approve(nt)) { status = 'review'; nt.submittedAt = ts; toast('Sent to your manager for approval', { tone: 'orange' }); }
          else { nt.approvedBy = me.id; nt.approvedAt = ts; }
        }
        if (status === 'progress' && (!t || t.status === 'todo')) nt.startedAt = ts;
        if (status === 'review' && (!t || t.status !== 'review')) nt.submittedAt = ts;
        nt.status = status;
        put('task:' + nt.id, nt);
        if (nt.assignee !== me.id && (!t || t.assignee !== nt.assignee)) AUTH.relay('task', [nt.assignee], `New task from ${firstName(me.id)}`, nt.title + (nt.due ? ` · due ${fmtDate(nt.due)}` : ''), '/#/tasks');
        const tref = { type: 'task', id: nt.id };
        if (!t) logAct(`created task "${nt.title}"${nt.assignee !== me.id ? ' for ' + firstName(nt.assignee) : ''}`, 'task', tref);
        else if (t.status !== nt.status) logAct(`moved task "${nt.title}" to ${TSTATUS[nt.status].label}`, 'task', tref);
        else logAct(`updated task "${nt.title}"`, 'task', tref);
        toast(t ? 'Task saved' : 'Task created', { tone: 'green', body: nt.title });
        close(); renderAll(true);
      });
      const ap = w.querySelector('[data-approve]'); if (ap) ap.addEventListener('click', () => { close(); saveTaskStatus(t, 'done', { approvedBy: me.id, approvedAt: Date.now() }); });
      const sb = w.querySelector('[data-sendback]'); if (sb) sb.addEventListener('click', () => { const note = w.querySelector('[name=notes]').value.trim(); close(); saveTaskStatus(t, 'progress', { notes: note }); });
      const del = w.querySelector('[data-del]'); if (del) del.addEventListener('click', () => confirmBox('Delete task?', `"${t.title}" will be removed for everyone.`, 'Delete', () => { remove('task:' + t.id); logAct(`deleted task "${t.title}"`, 'task'); close(); toast('Task deleted', { tone: 'red' }); renderAll(true); }, true));
    },
  });
}

function quickAdd() {
  if (currentView === 'sales') return openDeal();
  if (currentView === 'clients' && can.manageClients()) return openClientForm();
  if (currentView === 'tasks') return openTask();
  const opt = (q, icon, t, s) => `<button class="card" data-q="${q}">${ic(icon)}<div style="font-weight:700;margin-top:8px;">${t}</div><div class="muted" style="font-size:12px;">${s}</div></button>`;
  openModal({
    title: 'Create new',
    body: `<div class="pick-grid">${opt('task', 'check', 'Task', 'Assign work to anyone')}${opt('deal', 'trend', 'Deal', 'Add to the sales pipeline')}${can.manageClients() ? opt('client', 'briefcase', 'Client', 'Onboard a new account') : ''}${opt('msg', 'chat', 'Message', 'Post to the team')}</div>`,
    onMount: (w, close) => w.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', () => {
      close(); const q = b.dataset.q;
      if (q === 'task') openTask(); else if (q === 'deal') openDeal(); else if (q === 'client') openClientForm(); else { navigate('messages'); setTimeout(() => $('#chatInput').focus(), 100); }
    })),
  });
}

/* ================= FILTER SETUP & EVENTS ================= */
function setupFilters() {
  $('#salesOwner').innerHTML = optList([{ v: 'all', l: 'All owners' }, { v: 'mine', l: 'My deals' }, ...TEAM.filter(u => u.dept === 'Sales' || u.role === 'admin').map(u => ({ v: u.id, l: u.name }))], 'all');
  $('#clientStatus').innerHTML = optList([{ v: 'all', l: 'All statuses' }, ...CLIENT_STATUS.map(s => ({ v: s.id, l: s.label }))], 'all');
  $('#clientService').innerHTML = optList([{ v: 'all', l: 'All services' }, ...SERVICES], 'all');
  $('#taskPriority').innerHTML = optList([{ v: 'all', l: 'All priorities' }, ...PRIORITIES], 'all');
  $('#taskAssignee').innerHTML = optList([{ v: 'all', l: 'Everyone' }, ...TEAM.map(u => ({ v: u.id, l: u.name }))], 'all');
  $('#taskStatus').innerHTML = optList([{ v: 'all', l: 'Any status' }, ...TASK_STATUS.map(s => ({ v: s.id, l: s.label }))], 'all');
  $('#taskDue').innerHTML = optList([{ v: 'all', l: 'Any due date' }, { v: 'overdue', l: 'Overdue' }, { v: 'today', l: 'Due today' }, { v: 'week', l: 'Next 7 days' }, { v: 'none', l: 'No due date' }], 'all');
  $('#salesStage').innerHTML = optList([{ v: 'all', l: 'All stages' }, { v: 'open', l: 'Open deals' }, { v: 'due', l: 'Follow-up due' }, ...STAGES.map(s => ({ v: s.id, l: s.label }))], 'all');
  taskScope = Prefs.get('taskScope_' + me.id, 'mine');
  setupFeatureFilters();
}

function bindEvents() {
  $('#loginForm').addEventListener('submit', attemptLogin);
  $('#signupForm').addEventListener('submit', attemptSignup);
  $('#forgotForm').addEventListener('submit', attemptForgot);
  $('#resetForm').addEventListener('submit', attemptReset);
  $('#loginScreen').addEventListener('click', e => {
    const sw = e.target.closest('[data-auth]');
    if (sw) {
      const carry = normEmp($('#loginEmp').value);
      showAuth(sw.dataset.auth);
      if (carry && sw.dataset.auth === 'forgot') $('#fgEmp').value = carry;
      if (carry && sw.dataset.auth === 'signup') $('#suEmp').value = carry;
      return;
    }
    const eye = e.target.closest('[data-eye]');
    if (eye) { const f = $('#' + eye.dataset.eye); const show = f.type === 'password'; f.type = show ? 'text' : 'password'; eye.innerHTML = ic(show ? 'eyeOff' : 'eye'); eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); }
  });
  $('#setChangePw').addEventListener('click', openChangePassword);
  $('#setDelete').addEventListener('click', openDeleteAccount);
  $('#setTestPush').addEventListener('click', async () => {
    try { await AUTH.testPush(); toast('Test notification sent', { tone: 'green', body: 'It should appear on this device in a few seconds.' }); }
    catch (e) { toast(e.message, { tone: 'red' }); }
  });
  $('#logoutBtn').addEventListener('click', logout);
  $('#setLogout').addEventListener('click', logout);
  $('#menuBtn').addEventListener('click', openSidebar);
  $('#scrim').addEventListener('click', () => closeSidebar());
  const toggleTheme = () => applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  $('#themeBtn').addEventListener('click', toggleTheme);
  $('#setTheme').addEventListener('click', toggleTheme);
  $('#bellBtn').addEventListener('click', () => navigate('messages'));
  $('#quickAddBtn').addEventListener('click', quickAdd);
  $('#addDealBtn').addEventListener('click', () => openDeal());
  $('#addClientBtn').addEventListener('click', () => openClientForm());
  $('#addTaskBtn').addEventListener('click', () => openTask());

  ['salesSearch', 'salesOwner', 'salesStage'].forEach(id => $('#' + id).addEventListener('input', renderSales));
  ['clientSearch', 'clientStatus', 'clientService'].forEach(id => $('#' + id).addEventListener('input', renderClients));
  ['taskSearch', 'taskPriority', 'taskAssignee', 'taskStatus', 'taskDue'].forEach(id => $('#' + id).addEventListener('input', renderTasks));
  $('#salesMode').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; salesMode = b.dataset.m; $$('#salesMode button').forEach(x => x.classList.toggle('on', x === b)); renderSales(); });
  $('#taskScope').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; taskScope = b.dataset.s; Prefs.set('taskScope_' + me.id, taskScope); renderTasks(); });
  $('#teamFilter').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; teamFilter = b.dataset.f; renderTeam(); });
  $('#ovRange').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; ovRange = b.dataset.r; $$('#ovRange button').forEach(x => x.classList.toggle('on', x === b)); renderOverview(); });

  $('#chatForm').addEventListener('submit', e => { e.preventDefault(); if (sendMessage($('#chatInput').value, chatChannel)) { $('#chatInput').value = ''; renderChat(true); } });
  $('#ovMsgForm').addEventListener('submit', e => { e.preventDefault(); if (sendMessage($('#ovMsgInput').value, 'general')) { $('#ovMsgInput').value = ''; renderOverview(); toast('Posted to #general', { tone: 'green' }); } });

  $('#setNotify').addEventListener('click', async () => {
    const sw = $('#setNotify');
    if (sw.disabled) return;
    sw.disabled = true;
    try {
      if ((await AUTH.pushState()) === 'on') {
        await AUTH.disablePush();
        Prefs.set('notify', false);
        toast('Notifications off on this device');
      } else {
        await AUTH.enablePush();
        Prefs.set('notify', true);
        toast('Notifications on', { tone: 'green', body: "You'll be notified about new tasks, @mentions, announcements and sign-ins." });
      }
    } catch (e) {
      toast(e.message, { tone: 'orange' });
    } finally { sw.disabled = false; renderSettings(); }
  });
  $('#setSound').addEventListener('click', () => { Prefs.set('sound', !Prefs.get('sound', true)); renderSettings(); chime(); });
  $('#setResync').addEventListener('click', async () => {
    await Store.init();
    let ok = false; try { await pull({ full: true }); ok = true; setSyncState(true); } catch (e) { setSyncState(false); }
    if (ok) await ensureSeed();
    updateSyncUI(); renderAll(true);
    toast(Store.mode === 'cloud' ? 'Live sync connected' : 'Still in local mode', { tone: Store.mode === 'cloud' ? 'green' : 'orange' });
  });
  $('#setReset').addEventListener('click', () => confirmBox('Reset demo data?', 'This replaces all clients, deals, tasks, messages and activity with the original sample data for the whole team. Sign-in history is kept.', 'Reset everything', async () => { await resetDemoData(); renderAll(true); toast('Demo data restored', { tone: 'green' }); }, true));
  $('#copyLink').addEventListener('click', () => { if (navigator.clipboard) navigator.clipboard.writeText(location.origin).then(() => toast('Link copied', { tone: 'green' }), () => toast(location.origin)); else toast(location.origin); });
  $('#setInstall').addEventListener('click', installApp);
  $('#installTopBtn').addEventListener('click', installApp);
  $('#installBannerBtn').addEventListener('click', installApp);
  $('#installNavBtn').addEventListener('click', () => { closeSidebar(); installApp(); });
  $('#installLoginBtn').addEventListener('click', installApp);
  $('#installDismiss').addEventListener('click', () => { Prefs.set('installDismissed', true); $('#installBanner').classList.add('hidden'); });

  // global delegated clicks — most specific target first, so an avatar inside a task row opens the
  // person's profile, a button inside a member card runs the button, and so on.
  document.addEventListener('click', e => {
    const t = sel => e.target.closest(sel);
    let el;
    if ((el = t('[data-action]'))) { e.preventDefault(); return runAction(el.dataset.action, el.dataset.arg, el); }
    if ((el = t('.nav-item[data-view], .bn[data-view]'))) return navigate(el.dataset.view);
    if ((el = t('[data-mention]'))) { e.preventDefault(); closeAllModals(); chatChannel = 'general'; navigate('messages'); const inp = $('#chatInput'); inp.value = `@${firstName(el.dataset.mention)} `; inp.focus(); return; }
    if ((el = t('[data-assign]'))) { e.preventDefault(); return openTask(null, { assignee: el.dataset.assign }); }
    if ((el = t('[data-advance]'))) { e.stopPropagation(); return advanceTask(el.dataset.advance); }
    if ((el = t('[data-chan]'))) { chatChannel = el.dataset.chan; renderChat(true); return; }
    if (e.target.id === 'showDoneBtn') { showAllDone = true; return renderTasks(); }
    if ((el = t('.chip-check'))) { e.preventDefault(); const inp = el.querySelector('input'); if (inp.disabled) return; inp.checked = !inp.checked; el.classList.toggle('on', inp.checked); return; }
    if ((el = t('.stage-steps button'))) { if (!el.disabled) el.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === el)); return; }
    if ((el = t('[data-member]'))) { e.preventDefault(); return openMember(el.dataset.member); }
    if ((el = t('[data-ref]'))) { e.preventDefault(); try { return openRef(JSON.parse(el.dataset.ref)); } catch (x) { return; } }
    if ((el = t('[data-go]'))) {
      e.preventDefault();
      if (el.dataset.preset) { try { applyPreset(el.dataset.go, JSON.parse(el.dataset.preset)); } catch (x) { /* bad preset */ } }
      closeAllModals();
      return navigate(el.dataset.go);
    }
    if ((el = t('[data-okr]'))) { e.preventDefault(); return openOkr(el.dataset.okr); }
    if ((el = t('[data-leave]'))) { e.preventDefault(); return openLeave(el.dataset.leave); }
    if ((el = t('[data-task]'))) { e.preventDefault(); return openTask(el.dataset.task); }
    if ((el = t('[data-deal]')) && !isDragging) { e.preventDefault(); return openDeal(el.dataset.deal); }
    if ((el = t('[data-client]'))) { e.preventDefault(); return openClient(el.dataset.client); }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (modalStack.length) return modalStack[modalStack.length - 1]();
    closeSidebar();
  });
}

/* ================= PWA INSTALL ================= */
let deferredPrompt = null;
const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// Links opened inside WhatsApp, Instagram, Facebook etc. load in a built-in browser that cannot install apps
const inAppBrowser = (() => {
  const ua = navigator.userAgent;
  if (/WhatsApp/i.test(ua)) return 'WhatsApp';
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return 'Facebook';
  if (/LinkedInApp/i.test(ua)) return 'LinkedIn';
  if (/\bLine\//i.test(ua)) return 'LINE';
  if (/Snapchat/i.test(ua)) return 'Snapchat';
  if (isIOS && /GSA\//i.test(ua)) return 'the Google app';
  if (/; wv\)/.test(ua)) return 'this app';
  return '';
})();
const isIOSNotSafari = isIOS && /CriOS|FxiOS|EdgiOS|OPiOS/i.test(navigator.userAgent);
const installEls = () => ['#installTopBtn', '#installNavBtn', '#installLoginBtn', '#installBanner'].map(q => $(q)).filter(Boolean);
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); deferredPrompt = e;
  if (!isStandalone() && !Prefs.get('installDismissed', false)) $('#installBanner').classList.remove('hidden');
});
window.addEventListener('appinstalled', () => { deferredPrompt = null; installEls().forEach(el => el.classList.add('hidden')); toast('STYL OPS HUB installed 🎉', { tone: 'green' }); });
async function installApp() {
  if (isStandalone()) return toast('You are already using the installed app', { tone: 'green' });
  if (deferredPrompt) { deferredPrompt.prompt(); const r = await deferredPrompt.userChoice; deferredPrompt = null; if (r.outcome !== 'accepted') toast('Install cancelled'); return; }
  if (inAppBrowser || isIOSNotSafari) {
    const where = isIOS ? 'Safari' : 'Chrome';
    const link = location.origin + '/';
    return openModal({
      title: 'Open in ' + where + ' to install',
      body: `<p style="margin:0 0 10px;line-height:1.6;">${inAppBrowser ? `You opened this link inside <b>${inAppBrowser}</b>. Its built-in browser can't install apps.` : 'On iPhone and iPad, only <b>Safari</b> can add apps to the Home Screen.'}</p><ol style="padding-left:18px;line-height:1.9;margin:0 0 12px;"><li>Tap the <b>${isIOS ? '⋯ / Share' : '⋮'}</b> menu in the corner.</li><li>Choose <b>Open in ${where}</b> (or "Open in browser"), or copy the link below and paste it into ${where}.</li><li>Then tap <b>Install app</b> again.</li></ol><div style="display:flex;gap:8px;"><input class="input" readonly value="${esc(link)}" style="flex:1;min-width:0;"><button class="btn btn-primary btn-sm" data-copy-link>Copy</button></div>`,
      foot: '<button class="btn btn-ghost" data-close>Close</button>',
      onMount: wrap => {
        wrap.querySelector('[data-copy-link]').addEventListener('click', () => {
          (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject()).then(() => toast('Link copied', { tone: 'green' }), () => toast('Press and hold the link to copy it'));
        });
      },
    });
  }
  openModal({
    title: 'Install STYL OPS HUB',
    body: isIOS
      ? `<ol style="padding-left:18px;line-height:1.9;margin:0 0 10px;"><li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button (square with arrow).</li><li>Choose <b>Add to Home Screen</b>, then tap <b>Add</b>.</li></ol><p class="muted" style="font-size:12.5px;">The app then opens full-screen from your Home Screen, like a native app.</p>`
      : `<ol style="padding-left:18px;line-height:1.9;margin:0 0 10px;"><li>Open the browser menu (<b>⋮</b> in Chrome, <b>⋯</b> in Edge).</li><li>Tap <b>Install app</b> or <b>Add to Home screen</b>, then <b>Install</b>.</li></ol><p class="muted" style="font-size:12.5px;line-height:1.6;">On a laptop, click the install icon at the right end of the address bar. Don't see the option? Reload the page once and wait a few seconds. If it's already installed, open STYL OPS from your home screen or app list.</p>`,
    foot: '<button class="btn btn-primary" data-close>Got it</button>',
  });
}
window.addEventListener('load', () => {
  if (isStandalone() || window.self !== window.top) { installEls().forEach(el => el.classList.add('hidden')); return; }
  if ((isIOS || inAppBrowser) && !Prefs.get('installDismissed', false)) { $('#installBanner').classList.remove('hidden'); $('#installBannerBtn').textContent = 'How?'; }
});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

/* ================= START ================= */
bindEvents();
boot();

/* STYL OPS HUB — Developer Console (/console.html)
   Who signed in, failed logins, lockouts, sign-ups, every account and the team list.
   Access is enforced by the DATABASE: hub_auth_events and other people's hub_accounts rows are
   only readable when hub_accounts.is_developer = true for the signed-in person. */
(function () {
  'use strict';
  const SB_URL = 'https://ntdfmyvqcmwdtqdsdgao.supabase.co';
  const SB_KEY = 'sb_publishable_FFnyRMsYs6UwB_vK0yg74A_Qwy7KxrU';
  const PROJECT_REF = 'ntdfmyvqcmwdtqdsdgao';
  const sb = window.supabase.createClient(SB_URL, SB_KEY, {
    auth: { flowType: 'implicit', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'styl-hub-console' },
  });

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const view = $('#devView');
  const when = iso => iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
  const device = ua => {
    const s = String(ua || '');
    const os = /Android/i.test(s) ? 'Android' : /iPhone|iPad/i.test(s) ? 'iOS' : /Windows/i.test(s) ? 'Windows' : /Macintosh/i.test(s) ? 'Mac' : /Linux/i.test(s) ? 'Linux' : 'Other';
    const br = /Edg\//.test(s) ? 'Edge' : /Chrome\//.test(s) ? 'Chrome' : /Firefox\//.test(s) ? 'Firefox' : /Safari\//.test(s) ? 'Safari' : '—';
    return `${os} · ${br}`;
  };
  const EV = {
    login_success: ['Login', 'ev-ok'], login_failed: ['Failed login', 'ev-bad'], login_locked: ['Locked out', 'ev-warn'],
    signup: ['Sign-up', 'ev-info'], signup_failed: ['Sign-up rejected', 'ev-bad'], password_reset_requested: ['Reset requested', 'ev-warn'],
    password_changed: ['Password changed', 'ev-info'], logout: ['Logout', 'ev-grey'], account_deleted: ['Account deleted', 'ev-bad'],
    push_enabled: ['Notifications on', 'ev-grey'],
  };

  function loginScreen(msg) {
    $('#devLogout').classList.add('hidden');
    view.innerHTML = `
      <form class="login-card dev-login" id="devForm" novalidate>
        <span class="eyebrow" style="display:block;text-align:center;margin-bottom:6px;">Developer Console</span>
        <p class="login-sub">Restricted — developer accounts only</p>
        <div class="login-error ${msg ? 'show' : ''}">${esc(msg || '')}</div>
        <div class="field"><label for="dEmp">Employee ID</label><input class="input" id="dEmp" autocomplete="username" autocapitalize="characters" maxlength="32"></div>
        <div class="field"><label for="dPw">Password</label><input class="input" id="dPw" type="password" autocomplete="current-password" maxlength="72"></div>
        <button class="btn btn-primary btn-block" type="submit" style="padding:12px;">Log in</button>
      </form>`;
    const f = $('#devForm');
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = $('button[type=submit]', f); btn.disabled = true; btn.textContent = 'Logging in…';
      try {
        const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ employee_id: $('#dEmp').value.trim().toUpperCase(), password: $('#dPw').value }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Login failed');
        const { error } = await sb.auth.setSession({ access_token: j.session.access_token, refresh_token: j.session.refresh_token });
        if (error) throw error;
        start();
      } catch (err) { loginScreen(err.message); }
    });
  }

  let data = { events: [], accounts: [], members: [] };
  let tab = 'events', q = '';

  async function load() {
    const [ev, ac, kv] = await Promise.all([
      sb.from('hub_auth_events').select('*').order('created_at', { ascending: false }).limit(500),
      sb.from('hub_accounts').select('user_id, employee_id, member_id, email, phone, is_developer, created_at, last_login_at').order('employee_id').limit(2000),
      sb.from('hub_kv').select('key, value').like('key', 'member:%').limit(2000),
    ]);
    const err = [ev, ac, kv].find(r => r.error);
    if (err) throw new Error(err.error.message);
    data = {
      events: ev.data || [],
      accounts: ac.data || [],
      members: (kv.data || []).map(r => r.value).filter(v => v && typeof v === 'object'),
      since24: new Date(Date.now() - 86400000).toISOString(),
    };
  }

  function render() {
    const e24 = data.events.filter(e => e.created_at >= data.since24);
    const n = ev => e24.filter(e => e.event === ev).length;
    const memberById = Object.fromEntries(data.members.map(m => [m.id, m]));
    const needle = q.trim().toLowerCase();
    const hit = (...vals) => !needle || vals.some(v => String(v || '').toLowerCase().includes(needle));
    const kpi = (label, value, tone) => `<div class="dev-kpi ${tone}"><small>${label}</small><b>${value}</b></div>`;

    let table = '';
    if (tab === 'events') {
      const rows = data.events.filter(e => hit(e.employee_id, e.event, e.ip, e.detail));
      table = `<table><thead><tr><th>Time</th><th>Event</th><th>Employee ID</th><th>Name</th><th>Device</th><th>IP</th><th>Detail</th></tr></thead><tbody>
        ${rows.map(e => {
          const [l, c] = EV[e.event] || [e.event, 'ev-grey'];
          const acct = data.accounts.find(a => a.employee_id === e.employee_id);
          const name = acct && memberById[acct.member_id] ? memberById[acct.member_id].name : '';
          return `<tr><td>${when(e.created_at)}</td><td><span class="ev ${c}">${esc(l)}</span></td><td>${esc(e.employee_id || '—')}</td><td>${esc(name)}</td><td>${esc(device(e.user_agent))}</td><td>${esc(e.ip || '—')}</td><td class="wrap">${esc(e.detail || '')}</td></tr>`;
        }).join('') || '<tr><td colspan="7" class="dev-empty">No events yet.</td></tr>'}
      </tbody></table>`;
    } else if (tab === 'accounts') {
      const rows = data.accounts.filter(a => { const m = memberById[a.member_id] || {}; return hit(a.employee_id, a.email, a.phone, m.name, m.role); });
      table = `<table><thead><tr><th>Employee ID</th><th>Name</th><th>Role</th><th>Login email</th><th>Mobile</th><th>Created</th><th>Last login</th><th>Status</th><th>Dev</th></tr></thead><tbody>
        ${rows.map(a => {
          const m = memberById[a.member_id];
          const st = !m ? '<span class="ev ev-bad">No member</span>' : m.removed ? '<span class="ev ev-bad">Removed</span>' : m.active === false ? '<span class="ev ev-warn">Deactivated</span>' : '<span class="ev ev-ok">Active</span>';
          return `<tr><td>${esc(a.employee_id)}</td><td>${esc(m ? m.name : '—')}</td><td>${esc(m ? m.role : '—')}</td><td>${esc(a.email)}</td><td>${esc(a.phone || '—')}</td><td>${when(a.created_at)}</td><td>${when(a.last_login_at)}</td><td>${st}</td><td>${a.is_developer ? '✓' : ''}</td></tr>`;
        }).join('') || '<tr><td colspan="9" class="dev-empty">No accounts yet.</td></tr>'}
      </tbody></table>`;
    } else {
      const byMember = Object.fromEntries(data.accounts.map(a => [a.member_id, a]));
      const rows = data.members.filter(m => hit(m.employeeId, m.name, m.email, m.role, m.dept));
      table = `<table><thead><tr><th>Employee ID</th><th>Name</th><th>Role</th><th>Department</th><th>Work email</th><th>Team status</th><th>Account</th></tr></thead><tbody>
        ${rows.map(m => `<tr><td>${esc(m.employeeId || '— not set —')}</td><td>${esc(m.name)}</td><td>${esc(m.role)}</td><td>${esc(m.dept || '')}</td><td>${esc(m.email || '—')}</td><td>${m.removed ? 'Removed' : m.active === false ? 'Deactivated' : 'Active'}</td><td>${byMember[m.id] ? '<span class="ev ev-ok">Created</span>' : '<span class="ev ev-grey">Not yet</span>'}</td></tr>`).join('') || '<tr><td colspan="7" class="dev-empty">No team members.</td></tr>'}
      </tbody></table>`;
    }

    view.innerHTML = `
      <h1>Security &amp; users</h1>
      <p class="dev-sub">Counts are for the last 24 hours. Only developer accounts can see this data.</p>
      <div class="dev-kpis">
        ${kpi('Accounts', data.accounts.length, 'blue')}
        ${kpi('Logins (24h)', n('login_success'), 'green')}
        ${kpi('Failed logins (24h)', n('login_failed'), n('login_failed') ? 'red' : '')}
        ${kpi('Lockouts (24h)', n('login_locked'), n('login_locked') ? 'orange' : '')}
        ${kpi('Sign-ups (24h)', n('signup'), '')}
      </div>
      <div class="dev-tabs">${[['events', 'Login activity'], ['accounts', 'Accounts'], ['team', 'Team list']].map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="dev-tools"><input class="input" id="devQ" type="search" placeholder="Filter by Employee ID, name, email, IP…" value="${esc(q)}"><button class="btn btn-ghost" id="devRefresh">Refresh</button></div>
      <div class="dev-table">${table}</div>
      <p class="dev-note">Latest 500 events. For the full database open the Supabase dashboard (developers only).</p>
      <div class="dev-links">
        <a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="https://supabase.com/dashboard/project/${PROJECT_REF}/editor">Database tables</a>
        <a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="https://supabase.com/dashboard/project/${PROJECT_REF}/auth/users">Auth users</a>
        <a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="https://supabase.com/dashboard/project/${PROJECT_REF}/logs/explorer">Logs</a>
        <a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="https://supabase.com/dashboard/project/${PROJECT_REF}/advisors/security">Security advisor</a>
      </div>`;

    $$('.dev-tabs button').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; render(); }));
    const qi = $('#devQ');
    qi.addEventListener('input', () => { q = qi.value; const pos = qi.selectionStart; render(); const n2 = $('#devQ'); n2.focus(); n2.setSelectionRange(pos, pos); });
    $('#devRefresh').addEventListener('click', async () => { try { await load(); render(); } catch (e) { view.insertAdjacentHTML('afterbegin', `<div class="login-error show">${esc(e.message)}</div>`); } });
  }

  async function start() {
    const session = (await sb.auth.getSession()).data.session;
    if (!session) return loginScreen();
    const { data: me } = await sb.from('hub_accounts').select('is_developer').eq('user_id', session.user.id).maybeSingle();
    if (!me || !me.is_developer) {
      await sb.auth.signOut({ scope: 'local' });
      return loginScreen('This account is not a developer account.');
    }
    $('#devLogout').classList.remove('hidden');
    view.innerHTML = '<p class="dev-sub">Loading…</p>';
    try { await load(); render(); } catch (e) { view.innerHTML = `<div class="login-error show">${esc(e.message)}</div>`; }
  }

  $('#devLogout').addEventListener('click', async () => { await sb.auth.signOut({ scope: 'local' }); loginScreen(); });
  start();
})();

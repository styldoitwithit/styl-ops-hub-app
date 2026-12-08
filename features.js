/* =====================================================================
   STYL OPS HUB — features.js
   OKRs · Leave · Team management · Member profiles · click-through
   helpers. Loaded after app.js and shares its globals (DB, me, TEAM,
   USER, helpers such as openModal / kpi / avatar / put).
   ===================================================================== */
'use strict';

/* ================= CLICK-THROUGH HELPERS ================= */
// Attribute string that makes any element navigate to a view with filters pre-applied.
const presetAttr = (view, obj) => `data-go="${view}" data-preset='${esc(JSON.stringify(obj || {}))}'`;

function applyPreset(view, p) {
  const root = document.getElementById('view-' + view);
  if (root) {   // start from a clean slate so the shortcut shows exactly what it promises
    root.querySelectorAll('.toolbar input').forEach(i => { i.value = ''; });
    root.querySelectorAll('.toolbar select').forEach(s => { if (s.querySelector('option[value="all"]')) s.value = 'all'; });
  }
  Object.entries(p || {}).forEach(([k, v]) => {
    if (k === 'taskScope') taskScope = v;
    else if (k === 'salesMode') { salesMode = v; $$('#salesMode button').forEach(b => b.classList.toggle('on', b.dataset.m === v)); }
    else if (k === 'teamFilter') teamFilter = v;
    else if (k === 'leaveTab') leaveTab = v;
    else { const el = document.getElementById(k); if (el) el.value = v; }
  });
}

const ACTIONS = {
  openMenu: () => openSidebar(),
  newOkr: () => openOkrForm(),
  newLeave: arg => openLeaveForm(arg ? { type: arg } : null),
  addMember: () => openMemberForm(),
  awayToday: () => openAwayList(today()),
  dayLeave: arg => openAwayList(arg),
  signinsToday: () => openSignInsToday(),
  monthWon: arg => openWonMonth(+arg || 0),
  calPrev: () => calShift(-1),
  calNext: () => calShift(1),
  calToday: () => { calMonth = null; renderLeave(); },
  okrFilter: arg => { const [k, v] = String(arg).split(':'); if (k === 'status') $('#okrStatus').value = v; if (k === 'owner') $('#okrOwner').value = v; renderOkrs(); },
  leaveFilter: arg => { const [tab, st] = String(arg).split(':'); leaveTab = tab; $('#leaveStatus').value = st || 'all'; renderLeave(); },
};
function runAction(name, arg, el) { const fn = ACTIONS[name]; if (fn) fn(arg, el); }

function openRef(ref) {
  if (!ref || !ref.type) return;
  const open = { deal: openDeal, task: openTask, client: openClient, okr: openOkr, leave: openLeave, member: openMember, meet: openMeeting }[ref.type];
  const exists = ref.type === 'member' ? USER[ref.id] : DB.get(ref.type + ':' + ref.id);
  if (!open || !exists) return toast('That item no longer exists', { tone: 'orange' });
  open(ref.id);
}

function matchDue(t, du) {
  if (du === 'all') return true;
  if (t.status === 'done') return false;
  if (!t.due) return du === 'none';
  const d = daysBetween(t.due, today());
  if (du === 'overdue') return d < 0 && t.status !== 'review';
  if (du === 'today') return d === 0;
  if (du === 'week') return d >= 0 && d <= 7;
  return du !== 'none';
}

const dealRow = d => `<div class="row click" data-deal="${d.id}">${avatar(d.owner, 'sm')}<div class="grow"><div class="title">${esc(d.company)}</div><div class="sub">${esc(STAGE[d.stage].label)} · ${esc(uname(d.owner))}${d.wonAt && d.stage === 'won' ? ' · won ' + fmtDate(d.wonAt) : ''}</div></div><b>${inrShort(d.value)}</b></div>`;

function openWonMonth(back) {
  const s = monthStart(back), e = monthStart(back - 1);
  const list = Deals().filter(d => d.stage === 'won' && d.wonAt >= s && d.wonAt < e).sort((a, b) => b.value - a.value);
  const label = new Date(s).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  openModal({
    title: `Deals won · ${label}`,
    body: `<p class="muted" style="margin:0 0 10px;">${list.length} deal${list.length === 1 ? '' : 's'} · <b style="color:var(--text)">${inr(sumValue(list))}</b></p>` +
      (list.length ? `<div class="list">${list.map(dealRow).join('')}</div>` : emptyBox('📭', 'No deals were won in this month.')),
    foot: `<button class="btn btn-ghost" data-close>Close</button><button class="btn btn-primary" ${presetAttr('sales', { salesMode: 'list', salesStage: 'won' })}>All won deals</button>`,
  });
}

// admins see everyone's sign-ins, managers their own team's, employees only their own
function visibleSignIns() {
  if (me.role === 'admin') return SignIns();
  const ids = me.role === 'manager' ? teamIdsOf(me.id) : [me.id];
  return SignIns().filter(h => ids.includes(h.user));
}
function openSignInsToday() {
  const list = visibleSignIns().filter(h => ymd(h.ts) === today());
  openModal({
    title: 'Sign-ins today',
    body: list.length ? `<div class="list">${list.map(h => `<div class="row click" data-member="${esc(h.user)}">${avatar(h.user, 'sm')}<div class="grow"><div class="title">${esc(uname(h.user))}</div><div class="sub">${esc(h.device || '')}</div></div>${pill(h.action === 'login' ? 'Signed in' : 'Signed out', h.action === 'login' ? 'green' : 'red')}<span class="time">${fmtTime(h.ts)}</span></div>`).join('')}</div>` : emptyBox('🕒', 'Nobody has signed in yet today.'),
    foot: '<button class="btn btn-ghost" data-close>Close</button>',
  });
}

/* ================= PERIODS (quarters / years) ================= */
function currentPeriod() { const d = new Date(); return `Q${Math.floor(d.getMonth() / 3) + 1} ${d.getFullYear()}`; }
function shiftQuarter(label, n) {
  const m = /^Q(\d) (\d{4})$/.exec(label); if (!m) return label;
  let q = +m[1] - 1 + n, y = +m[2];
  y += Math.floor(q / 4); q = ((q % 4) + 4) % 4;
  return `Q${q + 1} ${y}`;
}
function periodRange(label) {
  const m = /^Q(\d) (\d{4})$/.exec(label);
  if (m) { const q = +m[1], y = +m[2]; return [new Date(y, (q - 1) * 3, 1).getTime(), new Date(y, q * 3, 1).getTime()]; }
  const y = +label || new Date().getFullYear();
  return [new Date(y, 0, 1).getTime(), new Date(y + 1, 0, 1).getTime()];
}
const periodKey = l => { const m = /^Q(\d) (\d{4})$/.exec(l); return m ? +m[2] * 10 + +m[1] : (+l) * 10 + 5; };
function periodChoices(extra = []) {
  const cur = currentPeriod();
  return [...new Set([shiftQuarter(cur, -1), cur, shiftQuarter(cur, 1), String(new Date().getFullYear()), ...extra])].sort((a, b) => periodKey(a) - periodKey(b));
}

/* ================= OKRs ================= */
const Okrs = () => col('okr:');
function krProgress(kr) {
  const s = +kr.start || 0, t = +kr.target, c = +kr.current || 0;
  if (t === s) return c >= t ? 1 : 0;
  return Math.max(0, Math.min(1, (c - s) / (t - s)));
}
function okrProgress(o) { const k = o.krs || []; return k.length ? k.reduce((a, kr) => a + krProgress(kr), 0) / k.length : 0; }
function okrStatus(o) {
  const p = okrProgress(o);
  if (p >= 0.999) return { id: 'done', label: 'Achieved', tone: 'green' };
  const [s, e] = periodRange(o.period), now = Date.now();
  if (now < s) return { id: 'upcoming', label: 'Not started', tone: 'muted' };
  const expected = Math.max(0, Math.min(1, (now - s) / (e - s)));   // how far through the period we are
  if (now >= e) return p >= 0.7 ? { id: 'on', label: 'Mostly met', tone: 'green' } : { id: 'off', label: 'Missed', tone: 'red' };
  if (p >= expected - 0.1) return { id: 'on', label: 'On track', tone: 'green' };
  if (p >= expected - 0.25) return { id: 'risk', label: 'At risk', tone: 'orange' };
  return { id: 'off', label: 'Off track', tone: 'red' };
}
const pct = p => Math.round(p * 100) + '%';
const toneColor = t => `var(--${t === 'muted' ? 'faint' : t})`;
const progressBar = (p, tone, lg) => `<div class="pbar${lg ? ' lg' : ''}"><span style="width:${Math.round(p * 100)}%;background:${toneColor(tone)}"></span></div>`;
function fmtKr(v, unit) {
  v = Number(v) || 0;
  if (unit === '₹') return inrShort(v);
  if (unit === '%') return Math.round(v * 10) / 10 + '%';
  return (Math.round(v * 10) / 10).toLocaleString('en-IN') + (unit ? ' ' + unit : '');
}
can.editOkr = o => isLead(me) || o.owner === me.id;
can.deleteOkr = o => isLead(me) || o.createdBy === me.id;

function okrCard(o) {
  const p = okrProgress(o), st = okrStatus(o);
  const last = (o.checkins || []).slice(-1)[0];
  return `<div class="card okr" data-okr="${o.id}">
    <div class="okr-top"><h4>${esc(o.objective)}</h4>${pill(st.label, st.tone)}</div>
    <div class="okr-prog"><b>${pct(p)}</b>${progressBar(p, st.tone, true)}</div>
    <div>${(o.krs || []).map(kr => `<div class="kr-row"><span class="kr-t">${esc(kr.title)}</span><span class="kr-v">${fmtKr(kr.current, kr.unit)} / ${fmtKr(kr.target, kr.unit)}</span></div><div class="kr-mini"><span style="width:${Math.round(krProgress(kr) * 100)}%;background:${toneColor(st.tone)}"></span></div>`).join('')}</div>
    <div class="okr-foot">${avatar(o.owner, 'sm')}<span><b style="color:var(--text)">${esc(uname(o.owner))}</b> · ${(o.krs || []).length} KR${(o.krs || []).length === 1 ? '' : 's'}</span><span style="flex:1"></span><span>${last ? 'Checked in ' + timeAgo(last.ts) : 'No check-ins yet'}</span></div>
  </div>`;
}

function setupFeatureFilters() {
  $('#okrStatus').innerHTML = optList([{ v: 'all', l: 'Any status' }, { v: 'on', l: 'On track' }, { v: 'risk', l: 'At risk' }, { v: 'off', l: 'Off track / missed' }, { v: 'done', l: 'Achieved' }, { v: 'upcoming', l: 'Not started' }], 'all');
  $('#leaveStatus').innerHTML = optList([{ v: 'all', l: 'Any status' }, ...Object.entries(LSTATUS).map(([v, s]) => ({ v, l: s.label }))], 'all');
  fillOwnerSelect();
  if (!$('#okrPeriod').value) $('#okrPeriod').innerHTML = optList(periodChoices(), currentPeriod());
}
function fillOwnerSelect() {
  const sel = $('#okrOwner'), cur = sel.value || 'all';
  sel.innerHTML = optList([{ v: 'all', l: 'Everyone' }, { v: me.id, l: 'My objectives' }, ...TEAM.filter(u => u.id !== me.id).map(u => ({ v: u.id, l: u.name }))], cur);
  if (!sel.value) sel.value = 'all';
}

function renderOkrs() {
  const perSel = $('#okrPeriod');
  const period = perSel.value || currentPeriod();
  perSel.innerHTML = optList(periodChoices(Okrs().map(o => o.period)), period);
  fillOwnerSelect();
  const owner = $('#okrOwner').value || 'all', stF = $('#okrStatus').value || 'all';
  const inPeriod = Okrs().filter(o => o.period === period);
  const avg = inPeriod.length ? inPeriod.reduce((a, o) => a + okrProgress(o), 0) / inPeriod.length : 0;
  const count = id => inPeriod.filter(o => okrStatus(o).id === id).length;
  const mine = inPeriod.filter(o => o.owner === me.id);
  const myAvg = mine.length ? mine.reduce((a, o) => a + okrProgress(o), 0) / mine.length : null;
  $('#okrKpis').innerHTML = [
    kpi('Team progress', pct(avg), `${inPeriod.length} objectives in ${period}`, 'target', 'accent', 'data-action="okrFilter" data-arg="status:all"'),
    kpi('On track', count('on') + count('done'), `${count('done')} achieved`, 'trend', 'green', 'data-action="okrFilter" data-arg="status:on"'),
    kpi('At risk', count('risk'), 'Slightly behind schedule', 'alert', 'orange', 'data-action="okrFilter" data-arg="status:risk"'),
    kpi('Off track', count('off'), 'Needs a plan', 'alert', 'red', 'data-action="okrFilter" data-arg="status:off"'),
    kpi('My progress', myAvg === null ? '—' : pct(myAvg), mine.length ? `${mine.length} objective${mine.length === 1 ? '' : 's'}` : 'Add your first objective', 'award', 'pink', `data-action="okrFilter" data-arg="owner:${me.id}"`),
  ].join('');
  const statusMatch = o => { const id = okrStatus(o).id; return stF === 'all' || id === stF || (stF === 'on' && id === 'done'); };
  const list = inPeriod.filter(o => (owner === 'all' || o.owner === owner) && statusMatch(o));
  if (!list.length) {
    $('#okrBody').innerHTML = `<div class="card">${emptyBox('🎯', inPeriod.length ? 'No objectives match these filters.' : `No objectives for ${esc(period)} yet.`)}<div style="text-align:center;margin-bottom:10px;"><button class="btn btn-primary btn-sm" data-action="newOkr">+ New objective</button></div></div>`;
    return;
  }
  // one responsive grid, ordered like the team list (leadership first); each card shows its owner
  const rank = Object.fromEntries(ALL_MEMBERS.map((u, i) => [u.id, i]));
  list.sort((a, b) => (rank[a.owner] ?? 99) - (rank[b.owner] ?? 99) || okrProgress(b) - okrProgress(a));
  $('#okrBody').innerHTML = `<div class="okr-grid">${list.map(okrCard).join('')}</div>`;
}

function openOkr(id) {
  const o = DB.get('okr:' + id); if (!o) return;
  const editable = can.editOkr(o), p = okrProgress(o), st = okrStatus(o);
  const checks = (o.checkins || []).slice().reverse();
  const body = `
    <div class="profile-head">${avatar(o.owner, 'lg', true)}<div class="grow"><div class="linkish" data-member="${o.owner}">${esc(uname(o.owner))}</div><div class="sub">${esc(o.period)} · created by ${esc(uname(o.createdBy))} on ${fmtDateLong(o.createdAt)}</div></div>${pill(st.label, st.tone)}</div>
    <div class="okr-prog" style="margin-bottom:16px;"><b>${pct(p)}</b>${progressBar(p, st.tone, true)}</div>
    <div class="section-title">Key results${editable ? '<span style="text-transform:none;font-weight:600;">Update the numbers, then save a check-in</span>' : ''}</div>
    ${(o.krs || []).map(kr => `<div class="kr-edit"><div class="kr-head"><span>${esc(kr.title)}</span><span>${pct(krProgress(kr))}</span></div>${progressBar(krProgress(kr), st.tone)}
      <div class="kr-in">${editable ? `<span>Current</span><input class="input" type="number" step="any" data-kr="${kr.id}" value="${esc(kr.current)}">` : `<span>Current <b style="color:var(--text)">${fmtKr(kr.current, kr.unit)}</b></span>`}<span>of ${fmtKr(kr.target, kr.unit)} (started at ${fmtKr(kr.start, kr.unit)})</span></div></div>`).join('')}
    ${editable ? `<div class="field"><label>Check-in note</label><textarea class="textarea" id="okrNote" placeholder="What moved this week? Any blockers?"></textarea></div>` : ''}
    <div class="section-title">Check-in history <span>${checks.length}</span></div>
    ${checks.length ? `<div class="timeline">${checks.slice(0, 12).map(c => `<div class="tl-item">${avatar(c.user, 'sm')}<div class="tl-body"><div class="tl-meta">${esc(uname(c.user))} · ${fmtDateTime(c.ts)} · progress ${pct(c.progress)}</div>${esc(c.note || 'Updated the numbers')}</div></div>`).join('')}</div>` : '<div class="muted" style="font-size:12.5px;">No check-ins yet.</div>'}`;
  const foot = `${can.deleteOkr(o) ? '<button class="btn btn-danger left" data-del>Delete</button>' : ''}<button class="btn btn-ghost" data-close>Close</button>${editable ? '<button class="btn btn-ghost" data-edit>Edit objective</button><button class="btn btn-primary" data-save>Save check-in</button>' : ''}`;
  openModal({
    title: o.objective, body, foot,
    onMount: (w, close) => {
      const save = w.querySelector('[data-save]');
      if (save) save.addEventListener('click', () => {
        const krs = (o.krs || []).map(kr => { const inp = w.querySelector(`[data-kr="${kr.id}"]`); return inp && inp.value !== '' ? { ...kr, current: Number(inp.value) } : kr; });
        const note = w.querySelector('#okrNote').value.trim();
        const changed = krs.some((kr, i) => kr.current !== o.krs[i].current);
        if (!changed && !note) return toast('Update a number or add a note first', { tone: 'orange' });
        const no = { ...o, krs, updatedAt: Date.now(), updatedBy: me.id };
        no.checkins = [...(o.checkins || []), { ts: Date.now(), user: me.id, note, progress: okrProgress(no) }].slice(-50);
        put('okr:' + o.id, no);
        logAct(`checked in on "${o.objective}" — ${pct(okrProgress(no))}`, 'okr', { type: 'okr', id: o.id });
        toast('Check-in saved', { tone: 'green', body: `${o.objective} · ${pct(okrProgress(no))}` });
        close(); renderAll(true);
      });
      const ed = w.querySelector('[data-edit]'); if (ed) ed.addEventListener('click', () => { close(); openOkrForm(o.id); });
      const del = w.querySelector('[data-del]');
      if (del) del.addEventListener('click', () => confirmBox('Delete objective?', `"${o.objective}" and its check-ins will be removed for everyone.`, 'Delete', () => { remove('okr:' + o.id); logAct(`deleted objective "${o.objective}"`, 'okr'); close(); toast('Objective deleted', { tone: 'red' }); renderAll(true); }, true));
    },
  });
}

function krFormRow(kr = {}) {
  return `<div class="kr-form-row" data-krid="${esc(kr.id || '')}">
    <input class="input kt" name="kt" placeholder="Key result, e.g. Sign 5 new clients" value="${esc(kr.title || '')}">
    <input class="input" name="ks" type="number" step="any" placeholder="Start" value="${esc(kr.start ?? 0)}">
    <input class="input" name="kg" type="number" step="any" placeholder="Target" value="${esc(kr.target ?? '')}">
    <input class="input" name="ku" placeholder="Unit" value="${esc(kr.unit || '')}" list="unitList">
    <button type="button" class="icon-btn" data-krdel title="Remove">${ic('x', 'sm')}</button>
  </div>`;
}
function openOkrForm(id, prefill) {
  const o = id ? DB.get('okr:' + id) : null;
  if (o && !can.editOkr(o)) return toast('You can only edit your own objectives', { tone: 'orange' });
  const v = o || { owner: me.id, period: $('#okrPeriod').value || currentPeriod(), krs: [{}, {}], ...(prefill || {}) };
  const body = `<div class="form-grid">
      ${field('Objective *', `<input class="input" name="objective" value="${esc(v.objective || '')}" placeholder="Ambitious, qualitative goal — e.g. Make every client launch on time">`, true)}
      ${field('Owner', `<select class="select" name="owner" ${isLead(me) ? '' : 'disabled'}>${teamOpts(v.owner)}</select>`)}
      ${field('Period', `<select class="select" name="period">${optList(periodChoices([v.period]), v.period)}</select>`)}
    </div>
    <div class="section-title" style="margin-top:4px;">Key results <span style="text-transform:none;font-weight:600;">Measurable · 2–5 recommended</span></div>
    <div class="kr-form-head"><span>Key result</span><span>Start</span><span>Target</span><span>Unit</span><span></span></div>
    <div id="krRows">${(v.krs || []).map(krFormRow).join('')}</div>
    <datalist id="unitList"><option value="₹"><option value="%"><option value="clients"><option value="deals"><option value="calls"><option value="posts"></datalist>
    <button type="button" class="btn btn-ghost btn-sm" id="addKr" style="margin:4px 0 10px;">+ Add key result</button>
    <div class="hint">Progress is measured from <b>Start</b> to <b>Target</b>. Use ₹ for money (shown as K / L / Cr) and % for percentages.</div>`;
  openModal({
    title: o ? 'Edit objective' : 'New objective', body,
    foot: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>${o ? 'Save changes' : 'Create objective'}</button>`,
    onMount: (w, close) => {
      const rows = w.querySelector('#krRows');
      w.querySelector('#addKr').addEventListener('click', () => { if (rows.children.length >= 8) return toast('Keep it focused — 8 key results max', { tone: 'orange' }); rows.insertAdjacentHTML('beforeend', krFormRow({})); });
      rows.addEventListener('click', e => { const b = e.target.closest('[data-krdel]'); if (b) b.closest('.kr-form-row').remove(); });
      w.querySelector('[data-save]').addEventListener('click', () => {
        const objective = w.querySelector('[name=objective]').value.trim();
        if (!objective) { w.querySelector('[name=objective]').classList.add('err'); return toast('Objective is required', { tone: 'red' }); }
        const krs = [];
        for (const r of rows.querySelectorAll('.kr-form-row')) {
          const title = r.querySelector('[name=kt]').value.trim(), target = r.querySelector('[name=kg]').value;
          if (!title && target === '') continue;
          if (!title || target === '') return toast('Each key result needs a title and a target', { tone: 'red' });
          const start = Number(r.querySelector('[name=ks]').value) || 0;
          if (Number(target) === start) return toast(`"${title}": target must differ from start`, { tone: 'red' });
          const prev = o && (o.krs || []).find(k => k.id === r.dataset.krid);
          krs.push({ id: prev ? prev.id : uid(), title, start, target: Number(target), unit: r.querySelector('[name=ku]').value.trim(), current: prev ? prev.current : start });
        }
        if (!krs.length) return toast('Add at least one key result', { tone: 'red' });
        const ts = Date.now();
        const no = { ...(o || { id: uid(), createdAt: ts, createdBy: me.id, checkins: [] }), objective, owner: isLead(me) ? w.querySelector('[name=owner]').value : (o ? o.owner : me.id), period: w.querySelector('[name=period]').value, krs, updatedAt: ts, updatedBy: me.id };
        put('okr:' + no.id, no);
        logAct(o ? `updated objective "${objective}"` : `set a new objective "${objective}"${no.owner !== me.id ? ' for ' + firstName(no.owner) : ''}`, 'okr', { type: 'okr', id: no.id });
        toast(o ? 'Objective saved' : 'Objective created', { tone: 'green', body: objective });
        $('#okrPeriod').value = no.period;
        close(); renderAll(true);
      });
    },
  });
}

/* ================= LEAVE ================= */
const LEAVE_TYPES = [
  { id: 'casual', label: 'Casual leave', allow: 12, tone: 'blue' },
  { id: 'sick', label: 'Sick leave', allow: 8, tone: 'orange' },
  { id: 'earned', label: 'Earned leave', allow: 12, tone: 'green' },
  { id: 'unpaid', label: 'Unpaid leave', allow: null, tone: 'muted' },
  { id: 'wfh', label: 'Work from home', allow: null, tone: 'accent' },
];
const LTYPE = Object.fromEntries(LEAVE_TYPES.map(t => [t.id, t]));
const LSTATUS = { pending: { label: 'Pending', tone: 'orange' }, approved: { label: 'Approved', tone: 'green' }, rejected: { label: 'Rejected', tone: 'red' }, cancelled: { label: 'Cancelled', tone: 'muted' } };
// Private leave details (reason, comments, decision note) are stored separately in leavep:<id>;
// the database only lets the person themself and managers/admins read them.
const withLeavePrivate = l => { const p = DB.get('leavep:' + l.id); if (!p) return l; const { id, user, ...priv } = p; return { ...l, ...priv }; };
const getLeave = id => { const l = DB.get('leave:' + id); return l ? withLeavePrivate(l) : null; };
const Leaves = () => col('leave:').map(withLeavePrivate);
const fmtDays = n => (Number(n) % 1 ? Number(n).toFixed(1) : String(Number(n) || 0));
const leaveDates = l => l.start === l.end ? `${fmtDate(l.start)}${l.half ? ' (half day)' : ''}` : `${fmtDate(l.start)} – ${fmtDate(l.end)}`;
function workingDays(start, end, half) {
  if (!start || !end || end < start) return 0;
  if (half && start === end) { const w = toDate(start).getDay(); return w === 0 || w === 6 ? 0 : 0.5; }
  let n = 0; const d = toDate(start);
  while (ymd(d) <= end) { const w = d.getDay(); if (w !== 0 && w !== 6) n++; d.setDate(d.getDate() + 1); }
  return n;
}
function leaveBalance(uid, year) {
  const mine = Leaves().filter(l => l.user === uid && toDate(l.start).getFullYear() === year);
  const out = {};
  LEAVE_TYPES.forEach(t => {
    const used = mine.filter(l => l.type === t.id && l.status === 'approved').reduce((a, l) => a + (+l.days || 0), 0);
    const pend = mine.filter(l => l.type === t.id && l.status === 'pending').reduce((a, l) => a + (+l.days || 0), 0);
    out[t.id] = { allow: t.allow, used, pending: pend, left: t.allow === null ? null : t.allow - used };
  });
  return out;
}
const leavesOn = (ds, inclPending) => Leaves().filter(l => (l.status === 'approved' || (inclPending && l.status === 'pending')) && l.start <= ds && l.end >= ds);
const awayOn = ds => leavesOn(ds, false).filter(l => l.type !== 'wfh');
function awayTag(uid) {
  const l = leavesOn(today(), false).find(x => x.user === uid);
  if (!l) return '';
  return l.type === 'wfh' ? '<span class="presence-txt" style="color:var(--accent)">Working from home today</span>' : `<span class="presence-txt away">On leave · back ${fmtDate(nextWorkday(l.end))}</span>`;
}
function nextWorkday(ds) { const d = toDate(ds); do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6); return ymd(d); }
function approverFor(uid) {
  const u = USER[uid]; if (!u) return null;
  if (u.role === 'employee') {
    const r = USER[u.reportsTo];
    if (r && isLead(r) && r.active !== false) return r;
    return TEAM.find(x => x.role === 'manager') || TEAM.find(x => x.role === 'admin') || null;
  }
  return TEAM.find(x => x.role === 'admin' && x.id !== uid) || null;
}
// Admins can approve anyone's leave (except their own); managers approve the people who report to them.
can.approveLeave = l => { if (!me || l.user === me.id) return false; if (me.role === 'admin') return true; const a = approverFor(l.user); return me.role === 'manager' && !!a && a.id === me.id; };
const canSeeLeaveDetail = l => l.user === me.id || isLead(me);

function leaveRow(l) {
  const t = LTYPE[l.type] || LTYPE.casual, s = LSTATUS[l.status] || LSTATUS.pending;
  const reason = canSeeLeaveDetail(l) && l.reason ? ' · ' + esc(l.reason) : '';
  return `<div class="row click" data-leave="${l.id}">${avatar(l.user, 'sm')}<div class="grow"><div class="title">${esc(uname(l.user))} · ${esc(t.label)}</div><div class="sub">${leaveDates(l)} · ${fmtDays(l.days)} day${+l.days === 1 ? '' : 's'}${reason}</div></div>${pill(s.label, s.tone)}</div>`;
}
function balanceHtml(uid, year, clickable) {
  const bal = leaveBalance(uid, year);
  return `<div class="bal-grid">${LEAVE_TYPES.filter(t => t.allow !== null).map(t => {
    const b = bal[t.id];
    return `<div class="bal${clickable ? ' click' : ''}" ${clickable ? `data-action="newLeave" data-arg="${t.id}" title="Apply for ${t.label.toLowerCase()}"` : ''}><div class="bl">${t.label}</div><div class="bv">${fmtDays(b.left)} <small>of ${t.allow} left</small></div>${progressBar(b.used / t.allow, t.tone)}<div class="bf">${fmtDays(b.used)} used${b.pending ? ` · ${fmtDays(b.pending)} pending` : ''}</div></div>`;
  }).join('')}</div>`;
}

let leaveTab = 'mine', calMonth = null;
const byStart = (a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : 0);
function renderLeave() {
  const year = new Date().getFullYear();
  const bal = leaveBalance(me.id, year);
  const all = Leaves();
  const toApprove = all.filter(l => l.status === 'pending' && can.approveLeave(l));
  const myPending = all.filter(l => l.user === me.id && l.status === 'pending');
  const away = leavesOn(today(), false);
  $('#leaveKpis').innerHTML = [
    ...['casual', 'sick', 'earned'].map(id => kpi(`${LTYPE[id].label} left`, fmtDays(bal[id].left), `of ${LTYPE[id].allow} · ${fmtDays(bal[id].used)} used`, 'calendar', LTYPE[id].tone, `data-action="newLeave" data-arg="${id}"`)),
    isLead(me)
      ? kpi('Awaiting your approval', toApprove.length, toApprove.length ? 'Tap to review' : 'All caught up', 'shield', toApprove.length ? 'red' : 'teal', 'data-action="leaveFilter" data-arg="team:pending"')
      : kpi('My pending requests', myPending.length, myPending.length ? 'Waiting for your manager' : 'Nothing pending', 'clock', 'teal', 'data-action="leaveFilter" data-arg="mine:pending"'),
    kpi('Out of office today', away.length, away.length ? away.map(x => firstName(x.user)).join(', ') : 'Everyone is in', 'plane', 'pink', 'data-action="awayToday"'),
  ].join('');
  $$('#leaveTab button').forEach(b => b.classList.toggle('on', b.dataset.t === leaveTab));
  $('#leaveStatus').classList.toggle('hidden', leaveTab === 'calendar');
  const st = $('#leaveStatus').value || 'all';
  const body = $('#leaveBody');
  if (leaveTab === 'calendar') { body.innerHTML = calendarHtml(); return; }
  if (leaveTab === 'mine') {
    const mine = all.filter(l => l.user === me.id && (st === 'all' || l.status === st)).sort(byStart);
    const appr = approverFor(me.id);
    body.innerHTML = `<div class="card" style="margin-bottom:16px;"><div class="card-head"><h3>My balance · ${year}</h3><span class="muted" style="font-size:12px;">${appr ? `Requests go to <span class="linkish" data-member="${appr.id}">${esc(appr.name)}</span>` : ''}</span></div>${balanceHtml(me.id, year, true)}</div>
      <div class="card" style="padding:6px 12px;">${mine.length ? `<div class="list">${mine.map(leaveRow).join('')}</div>` : emptyBox('🌴', 'No leave requests here. Tap “Request leave” to apply.')}</div>`;
    return;
  }
  let list = all.filter(l => (isLead(me) ? true : l.status === 'approved') && (st === 'all' || l.status === st));
  const rank = { pending: 0, approved: 1, rejected: 2, cancelled: 3 };
  list.sort((a, b) => rank[a.status] - rank[b.status] || byStart(a, b));
  const note = isLead(me) ? (toApprove.length ? `<div class="hint warn">${toApprove.length} request${toApprove.length === 1 ? '' : 's'} need${toApprove.length === 1 ? 's' : ''} your decision.</div>` : '') : '<div class="hint">You can see approved leave for the whole team. Reasons stay private to managers.</div>';
  body.innerHTML = note + `<div class="card" style="padding:6px 12px;">${list.length ? `<div class="list">${list.map(leaveRow).join('')}</div>` : emptyBox('🌴', 'No leave requests match this filter.')}</div>`;
}
function calShift(n) { const b = calMonth || new Date(new Date().getFullYear(), new Date().getMonth(), 1); calMonth = new Date(b.getFullYear(), b.getMonth() + n, 1); renderLeave(); }
function calendarHtml() {
  const base = calMonth || new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const offset = (base.getDay() + 6) % 7;   // Monday-first grid
  const daysIn = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
  const cells = Math.ceil((offset + daysIn) / 7) * 7;
  const start = new Date(base.getFullYear(), base.getMonth(), 1 - offset);
  const lead = isLead(me);
  let html = '';
  for (let i = 0; i < cells; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i), ds = ymd(d), w = d.getDay();
    const list = leavesOn(ds, lead);
    const chips = list.slice(0, 3).map(l => { const t = LTYPE[l.type] || LTYPE.casual; return `<span class="chip tone-${t.tone}${l.status === 'pending' ? ' pending' : ''}" title="${esc(uname(l.user))} · ${t.label}${l.status === 'pending' ? ' (pending)' : ''}"><span class="cn-full">${esc(firstName(l.user))}</span><span class="cn-short">${initials(uname(l.user))}</span></span>`; }).join('');
    html += `<div class="day${d.getMonth() !== base.getMonth() ? ' out' : ''}${w === 0 || w === 6 ? ' wkend' : ''}${ds === today() ? ' today' : ''}" data-action="dayLeave" data-arg="${ds}"><span class="dnum">${d.getDate()}</span><div class="chips">${chips}</div>${list.length > 3 ? `<span class="more">+${list.length - 3} more</span>` : ''}</div>`;
  }
  return `<div class="card"><div class="cal-head"><h3>${base.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</h3>
      <button class="icon-btn" data-action="calPrev" aria-label="Previous month">${ic('chevL')}</button><button class="btn btn-ghost btn-sm" data-action="calToday">Today</button><button class="icon-btn" data-action="calNext" aria-label="Next month">${ic('chevR')}</button></div>
    <div class="cal">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="dow">${d}</div>`).join('')}${html}</div>
    <div class="legend" style="margin-top:12px;">${LEAVE_TYPES.map(t => `<span><i style="background:${toneColor(t.tone)}"></i>${t.label}</span>`).join('')}${lead ? '<span><i style="background:transparent;outline:1px dashed var(--muted)"></i>Pending</span>' : ''}</div></div>`;
}
function openAwayList(ds) {
  const list = leavesOn(ds, isLead(me));
  const future = ds >= today();
  openModal({
    title: `Out of office · ${fmtDateLong(ds)}`,
    body: list.length ? `<div class="list">${list.map(leaveRow).join('')}</div>` : emptyBox('✅', 'Everyone is working on this day.'),
    foot: `<button class="btn btn-ghost" data-close>Close</button>${future ? '<button class="btn btn-primary" data-req>Request leave for this day</button>' : ''}`,
    onMount: (w, close) => { const b = w.querySelector('[data-req]'); if (b) b.addEventListener('click', () => { close(); openLeaveForm({ start: ds, end: ds }); }); },
  });
}

function openLeaveForm(prefill) {
  const v = { type: 'casual', start: dayOffset(1), end: dayOffset(1), half: false, reason: '', ...(prefill || {}) };
  if (!v.end || v.end < v.start) v.end = v.start;
  const appr = approverFor(me.id);
  const body = `<div class="form-grid">
      ${field('Leave type', `<select class="select" name="type">${optList(LEAVE_TYPES.map(t => ({ v: t.id, l: t.label })), v.type)}</select>`, true)}
      ${field('From', `<input class="input" type="date" name="start" value="${esc(v.start)}">`)}
      ${field('To', `<input class="input" type="date" name="end" value="${esc(v.end)}">`)}
      <label class="chk-line full"><input type="checkbox" name="half" ${v.half ? 'checked' : ''}> Half day (single date only)</label>
      ${field('Reason', `<textarea class="textarea" name="reason" placeholder="A short note for your manager">${esc(v.reason)}</textarea>`, true)}
    </div><div class="hint" id="leaveCalc"></div>`;
  openModal({
    title: 'Request leave', body,
    foot: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>Submit request</button>`,
    onMount: (w, close) => {
      const get = () => {
        const type = w.querySelector('[name=type]').value, start = w.querySelector('[name=start]').value;
        let end = w.querySelector('[name=end]').value; if (!end || end < start) end = start;
        const half = w.querySelector('[name=half]').checked && start === end;
        const days = workingDays(start, end, half);
        const t = LTYPE[type], b = leaveBalance(me.id, toDate(start || today()).getFullYear())[type];
        const overlap = Leaves().find(l => l.user === me.id && (l.status === 'pending' || l.status === 'approved') && l.start <= end && l.end >= start);
        let msg = '', cls = 'hint', ok = true;
        if (!start) { msg = 'Pick a start date.'; ok = false; }
        else if (overlap) { msg = `Overlaps your ${LSTATUS[overlap.status].label.toLowerCase()} ${LTYPE[overlap.type].label.toLowerCase()} (${leaveDates(overlap)}).`; cls += ' err'; ok = false; }
        else if (!days) { msg = 'These dates fall on a weekend — no working days selected.'; cls += ' err'; ok = false; }
        else if (t.allow !== null && days > b.left - b.pending) { msg = `<b>${fmtDays(days)} working day${days === 1 ? '' : 's'}</b> — but only ${fmtDays(b.left - b.pending)} ${t.label.toLowerCase()} left after pending requests. Choose unpaid leave for the rest.`; cls += ' err'; ok = false; }
        else { msg = `<b>${fmtDays(days)} working day${days === 1 ? '' : 's'}</b>${t.allow !== null ? ` · ${fmtDays(b.left - b.pending - days)} ${t.label.toLowerCase()} left after this` : ''}${appr ? ` · goes to <b>${esc(appr.name)}</b> for approval` : ''}`; cls += ' ok'; }
        return { type, start, end, half, days, ok, msg, cls };
      };
      const calc = () => { const r = get(); const el = w.querySelector('#leaveCalc'); el.className = r.cls; el.innerHTML = r.msg; };
      w.querySelectorAll('[name=type],[name=start],[name=end],[name=half]').forEach(i => { i.addEventListener('input', calc); i.addEventListener('change', calc); });
      calc();
      w.querySelector('[data-save]').addEventListener('click', () => {
        const r = get();
        if (!r.ok) return toast('Please fix the dates first', { tone: 'red' });
        const ts = Date.now(), id = uid();
        const l = { id, user: me.id, type: r.type, start: r.start, end: r.end, half: r.half, days: r.days, reason: w.querySelector('[name=reason]').value.trim(), status: 'pending', createdAt: ts, updatedAt: ts, updatedBy: me.id, comments: [] };
        put('leave:' + id, l);
        logAct(`requested ${fmtDays(r.days)} day${r.days === 1 ? '' : 's'} of ${LTYPE[r.type].label.toLowerCase()} (${leaveDates(l)})`, 'leave', { type: 'leave', id });
        toast('Leave request submitted', { tone: 'green', body: appr ? `Waiting for ${appr.name}` : leaveDates(l) });
        close(); renderAll(true);
      });
    },
  });
}

function openLeave(id) {
  const l = getLeave(id); if (!l) return;
  const t = LTYPE[l.type] || LTYPE.casual, s = LSTATUS[l.status] || LSTATUS.pending;
  const detail = canSeeLeaveDetail(l), approver = can.approveLeave(l) && l.status === 'pending', mine = l.user === me.id;
  const canCancel = mine && (l.status === 'pending' || (l.status === 'approved' && l.start > today()));
  const b = leaveBalance(l.user, toDate(l.start).getFullYear())[l.type];
  const appr = approverFor(l.user);
  const comments = l.comments || [];
  const body = `
    <div class="profile-head">${avatar(l.user, 'lg', true)}<div class="grow"><div class="linkish" data-member="${l.user}" style="font-size:15px;">${esc(uname(l.user))}</div><div class="sub">${esc(USER[l.user] ? USER[l.user].title : '')}</div></div>${pill(s.label, s.tone)}</div>
    <div class="detail-grid">
      <div><div class="dl">Type</div><div class="dv">${t.label}</div></div>
      <div><div class="dl">Dates</div><div class="dv">${leaveDates(l)}</div></div>
      <div><div class="dl">Working days</div><div class="dv">${fmtDays(l.days)}</div></div>
      <div><div class="dl">Applied</div><div class="dv">${fmtDateTime(l.createdAt)}</div></div>
      <div><div class="dl">${l.decidedBy ? 'Decided by' : 'Approver'}</div><div class="dv">${l.decidedBy ? `<span class="linkish" data-member="${l.decidedBy}">${esc(uname(l.decidedBy))}</span> · ${fmtDate(l.decidedAt)}` : appr ? `<span class="linkish" data-member="${appr.id}">${esc(appr.name)}</span>` : '—'}</div></div>
      <div><div class="dl">${t.label} balance</div><div class="dv">${b.left === null ? 'Not limited' : `${fmtDays(b.left)} of ${b.allow} left`}</div></div>
    </div>
    ${detail && l.reason ? `<div class="dl">Reason</div><div class="note-card" style="margin-top:6px;">${esc(l.reason)}</div>` : ''}
    ${l.decisionNote ? `<div class="dl">Decision note</div><div class="note-card" style="margin-top:6px;">${esc(l.decisionNote)}</div>` : ''}
    ${approver ? `<div class="field"><label>Note to ${esc(firstName(l.user))} (required to reject)</label><textarea class="textarea" id="decisionNote" placeholder="e.g. Approved — please hand over the poster tasks before you go."></textarea></div>` : ''}
    ${detail ? `<div class="section-title">Comments <span>${comments.length}</span></div>
      ${comments.length ? `<div class="timeline">${comments.map(c => `<div class="tl-item">${avatar(c.user, 'sm')}<div class="tl-body"><div class="tl-meta">${esc(uname(c.user))} · ${fmtDateTime(c.ts)}</div>${esc(c.text)}</div></div>`).join('')}</div>` : '<div class="muted" style="font-size:12.5px;">No comments yet — use this to ask for details or hand-over notes.</div>'}
      <div class="chat-input" style="padding:12px 0 0;border:none;background:none;"><input class="input" id="leaveComment" placeholder="Add a comment…" maxlength="500"><button class="btn btn-ghost btn-sm" data-comment>Post</button></div>` : ''}`;
  const foot = `${canCancel ? '<button class="btn btn-danger left" data-cancel>Cancel request</button>' : ''}<button class="btn btn-ghost" data-close>Close</button>${approver ? '<button class="btn btn-warn" data-reject>Reject</button><button class="btn btn-success" data-approve>Approve</button>' : ''}`;
  openModal({
    title: `${t.label} · ${leaveDates(l)}`, body, foot,
    onMount: (w, close) => {
      const save = (patch, verb, tone) => {
        const nl = { ...l, ...patch, updatedAt: Date.now(), updatedBy: me.id };
        calSync('leave', l.id, put('leave:' + l.id, nl));
        logAct(`${verb} ${firstName(l.user) === firstName(me.id) && mine ? 'their' : firstName(l.user) + "'s"} ${t.label.toLowerCase()} (${leaveDates(l)})`, 'leave', { type: 'leave', id: l.id });
        toast(`Leave ${patch.status || 'updated'}`, { tone, body: `${uname(l.user)} · ${leaveDates(l)}` });
        close(); renderAll(true);
      };
      const ap = w.querySelector('[data-approve]');
      if (ap) ap.addEventListener('click', () => save({ status: 'approved', decidedBy: me.id, decidedAt: Date.now(), decisionNote: w.querySelector('#decisionNote').value.trim() }, 'approved', 'green'));
      const rj = w.querySelector('[data-reject]');
      if (rj) rj.addEventListener('click', () => {
        const note = w.querySelector('#decisionNote').value.trim();
        if (!note) { w.querySelector('#decisionNote').classList.add('err'); return toast('Add a short reason so they know why', { tone: 'orange' }); }
        save({ status: 'rejected', decidedBy: me.id, decidedAt: Date.now(), decisionNote: note }, 'rejected', 'red');
      });
      const cn = w.querySelector('[data-cancel]');
      if (cn) cn.addEventListener('click', () => confirmBox('Cancel this leave request?', `${t.label} · ${leaveDates(l)} will be withdrawn and the days returned to your balance.`, 'Cancel request', () => save({ status: 'cancelled' }, 'cancelled', 'orange'), true));
      const cm = w.querySelector('[data-comment]');
      if (cm) {
        const post = () => {
          const text = w.querySelector('#leaveComment').value.trim(); if (!text) return;
          put('leave:' + l.id, { ...l, comments: [...comments, { ts: Date.now(), user: me.id, text: text.slice(0, 500) }], updatedAt: Date.now(), updatedBy: me.id });
          close(); openLeave(l.id);
        };
        cm.addEventListener('click', post);
        w.querySelector('#leaveComment').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); post(); } });
      }
    },
  });
}

/* ================= TEAM: list, profiles, add / edit members ================= */
let teamFilter = 'all';
can.manageTeam = () => !!me && me.role === 'admin';

function renderTeam() {
  const states = TEAM.map(u => presenceOf(u.id).state);
  const n = r => TEAM.filter(u => u.role === r).length;
  const away = leavesOn(today(), false);
  $('#teamKpis').innerHTML = [
    kpi('Team members', TEAM.length, `${n('admin')} admins · ${n('manager')} managers · ${n('employee')} employees`, 'users', 'accent', presetAttr('team', { teamFilter: 'all' })),
    kpi('Online now', states.filter(s => s === 'online').length, `${states.filter(s => s === 'away').length} away`, 'wifi', 'green', presetAttr('team', { teamFilter: 'online' })),
    kpi('Out of office', away.length, away.length ? away.map(l => firstName(l.user)).join(', ') : 'Everyone is in today', 'plane', 'orange', 'data-action="awayToday"'),
    me.role === 'employee'
      ? kpi('Departments', new Set(TEAM.map(u => u.dept).filter(Boolean)).size, [...new Set(TEAM.map(u => u.dept).filter(Boolean))].join(' · '), 'briefcase', 'blue')
      : kpi('Sign-ins today', visibleSignIns().filter(h => h.action === 'login' && ymd(h.ts) === today()).length, 'Tap to see who', 'shield', 'blue', 'data-action="signinsToday"'),
  ].join('');
  $('#teamLogCard').classList.toggle('hidden', me.role === 'employee');
  $('#teamLogTitle').textContent = me.role === 'manager' ? 'Sign-in / sign-out log · my team' : 'Sign-in / sign-out log';
  $('#addMemberBtn').classList.toggle('hidden', !can.manageTeam());
  $('#teamInactiveBtn').classList.toggle('hidden', !can.manageTeam());
  $$('#teamFilter button').forEach(b => b.classList.toggle('on', b.dataset.f === teamFilter));
  const tasks = Tasks(), deals = Deals();
  const order = { online: 0, away: 1, offline: 2 }, roleOrder = { admin: 0, manager: 1, employee: 2 };
  const pool = teamFilter === 'inactive' ? ALL_MEMBERS.filter(u => u.active === false && !u.removed) : TEAM;
  const list = pool.filter(u => {
    if (teamFilter === 'all' || teamFilter === 'inactive') return true;
    if (teamFilter === 'online') return presenceOf(u.id).state !== 'offline';
    if (teamFilter === 'leave') return away.some(l => l.user === u.id);
    return u.role === teamFilter;
  }).sort((a, b) => order[presenceOf(a.id).state] - order[presenceOf(b.id).state] || roleOrder[a.role] - roleOrder[b.role]);
  $('#teamGrid').innerHTML = list.map(u => {
    const ot = tasks.filter(t => t.assignee === u.id && t.status !== 'done').length;
    const od = deals.filter(d => d.owner === u.id && OPEN_STAGES.includes(d.stage)).length;
    const inactive = u.active === false;
    return `<div class="card member-card" data-member="${u.id}" style="${inactive ? 'opacity:.6' : ''}"><div class="member">${avatar(u.id, 'lg', true)}<div class="m-meta"><b>${esc(u.name)}${u.id === me.id ? ' <span class="muted" style="font-weight:500;">(you)</span>' : ''}</b><small>${esc(u.title || '')} · ${esc(u.dept || '')}</small><div style="margin-top:4px;">${inactive ? '<span class="presence-txt offline">Deactivated</span>' : (awayTag(u.id) || presenceText(u.id))}</div></div>${roleBadge(u)}</div>
      <div style="display:flex;gap:6px;margin-top:14px;align-items:center;flex-wrap:wrap;"><span class="tag">${ot} open task${ot === 1 ? '' : 's'}</span>${od ? `<span class="tag">${od} open deal${od === 1 ? '' : 's'}</span>` : ''}<span style="flex:1"></span>${u.id !== me.id && !inactive ? `<button class="btn btn-ghost btn-xs" data-mention="${u.id}">Message</button><button class="btn btn-ghost btn-xs" data-assign="${u.id}">Assign task</button>` : ''}</div></div>`;
  }).join('') || emptyBox('👀', 'Nobody matches this filter right now.');
  const hist = visibleSignIns().slice(0, 60);
  $('#teamLog').innerHTML = hist.length ? `<div class="list">${hist.map(h => `<div class="row click" data-member="${esc(h.user)}">${avatar(h.user, 'sm')}<div class="grow"><div class="title">${esc(uname(h.user))} ${USER[h.user] ? roleBadge(USER[h.user]) : ''}</div><div class="sub">${esc(h.device || '')} · ${fmtDateTime(h.ts)}</div></div>${pill(h.action === 'login' ? 'Signed in' : 'Signed out', h.action === 'login' ? 'green' : 'red')}</div>`).join('')}</div>` : emptyBox('🕒', 'No sign-ins recorded yet.');
}

function openMember(id) {
  const u = USER[id]; if (!u) return;
  const self = id === me.id, inactive = u.active === false;
  const tasks = Tasks().filter(t => t.assignee === id && t.status !== 'done').sort((a, b) => (a.due || '9') < (b.due || '9') ? -1 : 1);
  const deals = Deals().filter(d => d.owner === id && OPEN_STAGES.includes(d.stage));
  const per = currentPeriod();
  const okrs = Okrs().filter(o => o.owner === id && o.period === per);
  const okrAvg = okrs.length ? okrs.reduce((a, o) => a + okrProgress(o), 0) / okrs.length : null;
  const year = new Date().getFullYear();
  const upcoming = Leaves().filter(l => l.user === id && l.end >= today() && (l.status === 'approved' || (l.status === 'pending' && (isLead(me) || self)))).sort((a, b) => (a.start < b.start ? -1 : 1));
  const ins = visibleSignIns().filter(h => h.user === id).slice(0, 5);
  const lastIn = visibleSignIns().find(h => h.user === id && h.action === 'login');
  const seeLog = me.role === 'admin' || self || teamIdsOf(me.id).includes(id);
  const reports = TEAM.filter(x => x.reportsTo === id);
  const mgr = USER[u.reportsTo];
  const showBal = self || isLead(me);
  const body = `
    <div class="profile-head">${avatar(id, 'lg', true, true)}<div class="grow"><h2>${esc(u.name)} ${roleBadge(u)}</h2><div class="sub">${esc(u.title || '')} · ${esc(u.dept || '')}</div><div style="margin-top:4px;">${u.removed ? '<span class="presence-txt offline">Removed from the team</span>' : inactive ? '<span class="presence-txt offline">Deactivated</span>' : (awayTag(id) || presenceText(id))}</div></div></div>
    <div class="detail-grid">
      ${self || isLead(me) ? `<div><div class="dl">Employee ID</div><div class="dv">${u.employeeId ? esc(u.employeeId) : '<span class="muted">Not set — an admin must add one before they can sign up</span>'}</div></div>` : ''}
      <div><div class="dl">Email</div><div class="dv">${u.email ? `<a href="mailto:${esc(u.email)}" style="color:var(--accent)">${esc(u.email)}</a>` : '—'}</div></div>
      <div><div class="dl">Phone</div><div class="dv">${u.phone ? `<a href="tel:${esc(String(u.phone).replace(/\s/g, ''))}" style="color:var(--accent)">${esc(u.phone)}</a>` : '—'}</div></div>
      <div><div class="dl">Reports to</div><div class="dv">${mgr ? `<span class="linkish" data-member="${mgr.id}">${esc(mgr.name)}</span>` : '—'}</div></div>
      <div><div class="dl">Joined</div><div class="dv">${u.joined ? fmtDateLong(u.joined) : '—'}</div></div>
      <div><div class="dl">Last sign-in</div><div class="dv">${seeLog ? (lastIn ? fmtDateTime(lastIn.ts) : 'Never') : '—'}</div></div>
      <div><div class="dl">Direct reports</div><div class="dv">${reports.length ? reports.map(r => `<span class="linkish" data-member="${r.id}">${esc(firstName(r.id))}</span>`).join(', ') : '—'}</div></div>
    </div>
    <div class="mini-stats four">
      <div class="click" ${presetAttr('tasks', { taskScope: self ? 'mine' : 'all', taskAssignee: id })}><div class="ml">Open tasks</div><div class="mv">${tasks.length}</div></div>
      <div class="click" ${presetAttr('sales', { salesMode: 'list', salesOwner: id, salesStage: 'open' })}><div class="ml">Open deals</div><div class="mv">${deals.length ? inrShort(sumValue(deals)) : '0'}</div></div>
      <div class="click" ${presetAttr('okrs', { okrOwner: id })}><div class="ml">OKRs ${esc(per)}</div><div class="mv">${okrAvg === null ? '—' : pct(okrAvg)}</div></div>
      <div class="${self ? 'click' : ''}" ${self ? presetAttr('leave', { leaveTab: 'mine' }) : ''}><div class="ml">Casual leave left</div><div class="mv">${showBal ? fmtDays(leaveBalance(id, year).casual.left) : '—'}</div></div>
    </div>
    <div class="section-title">Open tasks <span>${tasks.length}</span></div>
    ${tasks.length ? `<div class="list">${tasks.slice(0, 6).map(t => `<div class="row click" data-task="${t.id}"><span class="prio ${t.priority}"></span><div class="grow"><div class="title">${esc(t.title)}</div><div class="sub">${t.clientId && clientById(t.clientId) ? esc(clientById(t.clientId).name) + ' · ' : ''}${TSTATUS[t.status].label}</div></div>${dueBadge(t.due)}</div>`).join('')}</div>` : '<div class="muted" style="font-size:12.5px;">No open tasks.</div>'}
    <div class="section-title">Objectives · ${esc(per)} <span>${okrs.length}</span></div>
    ${okrs.length ? `<div class="list">${okrs.map(o => { const st = okrStatus(o); return `<div class="row click" data-okr="${o.id}"><div class="grow"><div class="title">${esc(o.objective)}</div><div class="kr-mini" style="margin-top:6px;"><span style="width:${Math.round(okrProgress(o) * 100)}%;background:${toneColor(st.tone)}"></span></div></div>${pill(st.label, st.tone)}<b style="min-width:42px;text-align:right;">${pct(okrProgress(o))}</b></div>`; }).join('')}</div>` : '<div class="muted" style="font-size:12.5px;">No objectives this quarter.</div>'}
    ${deals.length ? `<div class="section-title">Open deals <span>${deals.length}</span></div><div class="list">${deals.map(dealRow).join('')}</div>` : ''}
    <div class="section-title">Upcoming leave <span>${upcoming.length}</span></div>
    ${upcoming.length ? `<div class="list">${upcoming.map(leaveRow).join('')}</div>` : '<div class="muted" style="font-size:12.5px;">No upcoming leave.</div>'}
    ${showBal ? `<div class="section-title">Leave balance · ${year}</div>${balanceHtml(id, year, false)}` : ''}
    ${!seeLog ? '' : `<div class="section-title">Recent sign-ins</div>`}
    ${!seeLog ? '' : ins.length ? `<div class="list">${ins.map(h => `<div class="row"><div class="grow"><div class="sub" style="color:var(--text)">${esc(h.device || '')}</div></div>${pill(h.action === 'login' ? 'Signed in' : 'Signed out', h.action === 'login' ? 'green' : 'red')}<span class="time">${fmtDateTime(h.ts)}</span></div>`).join('')}</div>` : '<div class="muted" style="font-size:12.5px;">Has not signed in yet.</div>'}`;
  const adminBtns = can.manageTeam() && !u.removed ? `<button class="btn btn-ghost left" data-edit>Edit</button>${!self ? `<button class="btn btn-ghost" data-toggle>${inactive ? 'Reactivate' : 'Deactivate'}</button><button class="btn btn-danger" data-remove>Remove</button>` : ''}` : '';
  const foot = `${adminBtns}<button class="btn btn-ghost" data-close>Close</button>${!self && !inactive ? `<button class="btn btn-ghost" data-mention="${id}">Message</button><button class="btn btn-primary" data-assign="${id}">Assign task</button>` : ''}`;
  openModal({
    title: self ? 'My profile' : 'Team member', body, foot,
    onMount: (w, close) => {
      w.addEventListener('click', e => { if (e.target.closest('[data-task],[data-okr],[data-leave],[data-deal],[data-assign]')) close(); });
      const ed = w.querySelector('[data-edit]'); if (ed) ed.addEventListener('click', () => { close(); openMemberForm(id); });
      const rm = w.querySelector('[data-remove]'); if (rm) rm.addEventListener('click', () => removeMember(id));
      const tg = w.querySelector('[data-toggle]');
      if (tg) tg.addEventListener('click', () => {
        if (!inactive && u.role === 'admin' && TEAM.filter(x => x.role === 'admin').length <= 1) return toast('Keep at least one active admin', { tone: 'red' });
        confirmBox(inactive ? `Reactivate ${u.name}?` : `Deactivate ${u.name}?`, inactive ? 'They will be able to sign in again.' : 'They will be signed out and can no longer sign in. Their tasks, deals and history are kept.', inactive ? 'Reactivate' : 'Deactivate', () => {
          put('member:' + id, { ...u, active: inactive, updatedAt: Date.now(), updatedBy: me.id });
          refreshTeam();
          logAct(`${inactive ? 'reactivated' : 'deactivated'} ${u.name}`, 'member', { type: 'member', id });
          toast(`${u.name} ${inactive ? 'reactivated' : 'deactivated'}`, { tone: inactive ? 'green' : 'orange' });
          close(); renderAll(true);
        }, !inactive);
      });
    },
  });
}

function openMemberForm(id) {
  if (!can.manageTeam()) return toast('Only admins can add or edit team members', { tone: 'orange' });
  const m = id ? USER[id] : null;
  const v = m || { role: 'employee', active: true, joined: today(), reportsTo: '' };
  const depts = [...new Set(ALL_MEMBERS.map(u => u.dept).filter(Boolean))];
  const body = `<div class="form-grid">
      ${field('Full name *', `<input class="input" name="name" value="${esc(v.name || '')}" placeholder="e.g. Kavin Raj">`, true)}
      ${field('Role', `<select class="select" name="role">${optList([{ v: 'employee', l: 'Employee' }, { v: 'manager', l: 'Manager' }, { v: 'admin', l: 'Admin' }], v.role)}</select>`)}
      ${field('Job title', `<input class="input" name="title" value="${esc(v.title || '')}" placeholder="e.g. Social Media Executive">`)}
      ${field('Department', `<input class="input" name="dept" list="deptList" value="${esc(v.dept || '')}" placeholder="Pick or type a new one"><datalist id="deptList">${depts.map(d => `<option value="${esc(d)}">`).join('')}</datalist>`)}
      ${field('Reports to', `<select class="select" name="reportsTo"><option value="">— Nobody —</option>${optList(TEAM.filter(u => u.id !== id).map(u => ({ v: u.id, l: `${u.name} (${ROLE_LABEL[u.role]})` })), v.reportsTo)}</select>`)}
      ${field('Employee ID *', `<input class="input" name="employeeId" value="${esc(v.employeeId || '')}" placeholder="e.g. STYL014" autocapitalize="characters" spellcheck="false" maxlength="32">`)}
      ${field('Work email *', `<input class="input" name="email" type="email" value="${esc(v.email || '')}" placeholder="name@company.com">`)}
      ${field('Phone', `<input class="input" name="phone" type="tel" value="${esc(v.phone || '')}">`)}
      ${field('Joined on', `<input class="input" name="joined" type="date" value="${esc(v.joined || '')}">`)}
    </div>
    <div class="hint"><b>Role permissions:</b> Admins see company figures and manage the team · Managers approve tasks and leave for the people who report to them · Employees manage their own tasks, deals, OKRs and leave.<br><b>Login:</b> the person opens the app → <b>Create your account</b> → enters this <b>Employee ID</b> and <b>work email</b>, their mobile number and a password of their choice. After that they sign in with Employee ID + password.</div>`;
  openModal({
    title: m ? `Edit ${m.name}` : 'Add team member', body,
    foot: `<button class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" data-save>${m ? 'Save changes' : 'Add member'}</button>`,
    onMount: (w, close) => w.querySelector('[data-save]').addEventListener('click', () => {
      const f = formVals(w);
      if (!f.name) { w.querySelector('[name=name]').classList.add('err'); return toast('Name is required', { tone: 'red' }); }
      f.employeeId = String(f.employeeId || '').trim().toUpperCase();
      f.email = String(f.email || '').trim().toLowerCase();
      if (!/^[A-Z0-9_-]{2,32}$/.test(f.employeeId)) { w.querySelector('[name=employeeId]').classList.add('err'); return toast('Employee ID is required: 2–32 letters, numbers, - or _', { tone: 'red' }); }
      if (ALL_MEMBERS.some(u => u.id !== id && String(u.employeeId || '').toUpperCase() === f.employeeId)) { w.querySelector('[name=employeeId]').classList.add('err'); return toast('Another member already has that Employee ID', { tone: 'red' }); }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) { w.querySelector('[name=email]').classList.add('err'); return toast('A valid work email is required — it is used to sign up and reset the password', { tone: 'red' }); }
      if (ALL_MEMBERS.some(u => u.id !== id && String(u.email || '').toLowerCase() === f.email)) { w.querySelector('[name=email]').classList.add('err'); return toast('Another member already uses that email', { tone: 'red' }); }
      if (ALL_MEMBERS.some(u => u.id !== id && u.name.toLowerCase() === f.name.toLowerCase())) return toast('Someone with that name already exists', { tone: 'red' });
      if (m && m.role === 'admin' && f.role !== 'admin' && TEAM.filter(x => x.role === 'admin').length <= 1) return toast('Keep at least one admin', { tone: 'red' });
      if (m && m.id === me.id && f.role !== 'admin') return toast("You can't remove your own admin role", { tone: 'red' });
      const ts = Date.now();
      const newId = m ? m.id : (f.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 18) || 'member') + '-' + Math.random().toString(36).slice(2, 6);
      const nm = { ...(m || { id: newId, active: true, createdAt: ts, createdBy: me.id, color: AV_COLORS[ALL_MEMBERS.length % AV_COLORS.length] }), name: f.name, role: f.role, title: f.title, dept: f.dept, reportsTo: f.reportsTo, employeeId: f.employeeId, email: f.email, phone: f.phone, joined: f.joined, updatedAt: ts, updatedBy: me.id };
      put('member:' + nm.id, nm);
      refreshTeam();
      setupFilters();
      logAct(m ? `updated ${nm.name}'s profile` : `added ${nm.name} to the team as ${ROLE_LABEL[nm.role].toLowerCase()}`, 'member', { type: 'member', id: nm.id });
      toast(m ? 'Profile saved' : `${nm.name} added to the team`, { tone: 'green', body: m ? '' : `They can now create their account with Employee ID ${nm.employeeId}.` });
      close(); renderAll(true);
      if (!m) setTimeout(() => openMember(nm.id), 250);
    }),
  });
}

/* ================= OVERVIEW EXTRAS ================= */
function renderOverviewExtras() {
  const per = currentPeriod();
  const okrs = Okrs().filter(o => o.period === per);
  $('#ovOkrTitle').textContent = `OKR progress · ${per}`;
  if (!okrs.length) {
    $('#ovOkrs').innerHTML = emptyBox('🎯', 'No objectives this quarter yet.') + '<div style="text-align:center"><button class="btn btn-primary btn-sm" data-action="newOkr">+ New objective</button></div>';
  } else {
    const avg = okrs.reduce((a, o) => a + okrProgress(o), 0) / okrs.length;
    const c = id => okrs.filter(o => okrStatus(o).id === id).length;
    const sorted = okrs.slice().sort((a, b) => (b.owner === me.id) - (a.owner === me.id) || okrProgress(a) - okrProgress(b)).slice(0, 5);
    $('#ovOkrs').innerHTML = `<div class="okr-prog" style="margin-bottom:8px;"><b style="font-size:22px;">${pct(avg)}</b>${progressBar(avg, 'accent', true)}</div>
      <div class="legend" style="margin-bottom:8px;"><span class="click" ${presetAttr('okrs', { okrStatus: 'on' })}><i style="background:var(--green)"></i>On track<b>${c('on') + c('done')}</b></span><span class="click" ${presetAttr('okrs', { okrStatus: 'risk' })}><i style="background:var(--orange)"></i>At risk<b>${c('risk')}</b></span><span class="click" ${presetAttr('okrs', { okrStatus: 'off' })}><i style="background:var(--red)"></i>Off track<b>${c('off')}</b></span></div>
      <div class="list">${sorted.map(o => { const st = okrStatus(o); return `<div class="row click" data-okr="${o.id}">${avatar(o.owner, 'sm')}<div class="grow"><div class="title">${esc(o.objective)}</div><div class="kr-mini" style="margin-top:6px;"><span style="width:${Math.round(okrProgress(o) * 100)}%;background:${toneColor(st.tone)}"></span></div></div><b style="min-width:42px;text-align:right;">${pct(okrProgress(o))}</b></div>`; }).join('')}</div>`;
  }
  const todayList = leavesOn(today(), false);
  const soon = Leaves().filter(l => l.status === 'approved' && l.start > today() && l.start <= dayOffset(14)).sort((a, b) => (a.start < b.start ? -1 : 1)).slice(0, 4);
  const pending = Leaves().filter(l => l.status === 'pending' && can.approveLeave(l)).length;
  $('#ovAway').innerHTML = `${pending ? `<div class="hint warn click" ${presetAttr('leave', { leaveTab: 'team', leaveStatus: 'pending' })}>${pending} leave request${pending === 1 ? '' : 's'} waiting for your approval →</div>` : ''}
    <div class="section-title" style="margin-top:0;">Today <span>${todayList.length}</span></div>
    ${todayList.length ? `<div class="list">${todayList.map(leaveRow).join('')}</div>` : '<div class="muted" style="font-size:12.5px;">Everyone is in today 🎉</div>'}
    <div class="section-title">Next 2 weeks <span>${soon.length}</span></div>
    ${soon.length ? `<div class="list">${soon.map(leaveRow).join('')}</div>` : '<div class="muted" style="font-size:12.5px;">No planned leave.</div>'}
    <div style="margin-top:12px;"><button class="btn btn-ghost btn-sm" data-action="newLeave">+ Request leave</button></div>`;
}

/* ================= BADGES & NOTIFICATIONS ================= */
function renderBadgesExtra() {
  applyRoleNav();
  const n = Leaves().filter(l => l.status === 'pending' && can.approveLeave(l)).length;
  const el = $('#cntLeave'); if (el) { el.textContent = n; el.classList.toggle('show', n > 0); }
}
let leaveWatch = null;
function extrasBaseline() { leaveWatch = Object.fromEntries(Leaves().map(l => [l.id, l.status + '|' + (l.comments || []).length])); }
function checkNewExtras() {
  if (!leaveWatch) return extrasBaseline();
  const next = {};
  Leaves().forEach(l => {
    const sig = l.status + '|' + (l.comments || []).length; next[l.id] = sig;
    const prev = leaveWatch[l.id];
    if (prev === sig || (l.updatedBy || l.user) === me.id) return;
    const t = LTYPE[l.type] || LTYPE.casual;
    if (!prev) {
      if (l.status === 'pending' && can.approveLeave(l)) {
        toast(`${firstName(l.user)} requested ${t.label.toLowerCase()}`, { user: l.user, body: `${leaveDates(l)} · ${fmtDays(l.days)} day(s)`, onClick: () => openLeave(l.id) });
        systemNotify('Leave request', `${uname(l.user)} · ${leaveDates(l)}`, 'leave-' + l.id);
      }
      return;
    }
    const [ps, pc] = prev.split('|');
    if (l.user === me.id && ps === 'pending' && (l.status === 'approved' || l.status === 'rejected')) {
      toast(`Your ${t.label.toLowerCase()} was ${l.status}`, { tone: l.status === 'approved' ? 'green' : 'red', body: `${leaveDates(l)}${l.decisionNote ? ' · ' + l.decisionNote : ''}`, onClick: () => openLeave(l.id) });
      systemNotify(`Leave ${l.status}`, leaveDates(l), 'leave-' + l.id);
    } else if (+pc < (l.comments || []).length && (l.user === me.id || can.approveLeave(l))) {
      const c = l.comments[l.comments.length - 1];
      if (c.user !== me.id) toast(`${firstName(c.user)} commented on a leave request`, { user: c.user, body: c.text, onClick: () => openLeave(l.id) });
    }
  });
  leaveWatch = next;
}

/* ================= TOOLBAR EVENTS FOR THE NEW VIEWS ================= */
(function bindFeatureEvents() {
  ['okrPeriod', 'okrOwner', 'okrStatus'].forEach(id => $('#' + id).addEventListener('change', () => renderOkrs()));
  $('#leaveStatus').addEventListener('change', () => renderLeave());
  $('#leaveTab').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; leaveTab = b.dataset.t; renderLeave(); });
})();

/* ================= SEED v2: members, OKRs, leave ================= */
function buildSeedV2() {
  const now = Date.now(), ago = d => now - d * DAY;
  const members = DEFAULT_TEAM.map(({ joinedDays, ...u }) => ({ ...u, joined: dayOffset(-joinedDays), createdAt: ago(joinedDays), createdBy: 'arjun' }));
  const per = currentPeriod(), prev = shiftQuarter(per, -1);
  const [ps] = periodRange(per);
  const elapsed = Math.max(0.1, Math.min(0.95, (now - ps) / (periodRange(per)[1] - ps)));
  const K = (title, start, target, frac, unit = '') => {
    const raw = start + (target - start) * Math.min(1, frac);
    return { id: uid(), title, start, target, unit, current: unit === '%' ? Math.round(raw * 10) / 10 : unit === '₹' ? Math.round(raw / 1000) * 1000 : Math.round(raw) };
  };
  const O = (id, owner, objective, krs, period = per, checkins = []) => ({ key: 'okr:' + id, value: { id, owner, objective, period, krs, createdBy: isLeadId(owner) ? owner : (USER[owner] && USER[owner].reportsTo) || 'arjun', createdAt: periodRange(period)[0] + 3 * DAY, updatedAt: ago(1), checkins } });
  const e = elapsed;
  const okrs = [
    O('o1', 'arjun', 'Grow STYL to ₹10L in monthly retainers', [K('Monthly recurring revenue', 650000, 1000000, e * 0.95, '₹'), K('New retainer clients signed', 0, 6, e * 1.05, 'clients'), K('Net revenue retention', 90, 105, e * 0.9, '%')], per, [{ ts: ago(6), user: 'arjun', note: 'Pixel Motors signed — MRR up ₹60K. Vega in final negotiation.', progress: e * 0.95 }]),
    O('o2', 'karthik', 'Build a predictable sales pipeline', [K('Qualified pipeline value', 0, 3000000, e * 0.95, '₹'), K('Discovery calls per week', 0, 15, e * 1.1, 'calls'), K('Proposal win rate', 20, 40, e * 0.8, '%')], per, [{ ts: ago(3), user: 'karthik', note: 'Added TrueNorth and Indigo to the pipe. Win rate still low on outbound.', progress: e * 0.9 }]),
    O('o3', 'rahul', 'Close 4 new deals this quarter', [K('Deals won', 0, 4, e * 0.75, 'deals'), K('Follow-ups logged on time', 0, 100, e * 0.95, '%')]),
    O('o4', 'sneha', 'Expand our existing accounts', [K('Upsell revenue', 0, 400000, e * 0.45, '₹'), K('Quarterly business reviews held', 0, 8, e * 0.6, 'QBRs')]),
    O('o5', 'divya', 'Deliver on time, every time', [K('Tasks completed before due date', 60, 90, e * 1.0, '%'), K('Client NPS', 30, 60, e * 1.05), K('Clients moved out of “at risk”', 0, 2, 0, 'clients')], per, [{ ts: ago(2), user: 'divya', note: 'Nimbus audit in progress with Vikram. On-time rate improving.', progress: e * 0.7 }]),
    O('o6', 'vikram', 'Lower cost per lead across ad accounts', [K('Average CPL reduction', 0, 25, e * 0.7, '%'), K('Campaigns with weekly A/B tests', 0, 8, e * 1.1, 'campaigns')]),
    O('o7', 'ananya', 'Ship every content calendar early', [K('Calendars approved by the 25th', 0, 9, e * 1.1, 'calendars'), K('Average engagement rate', 2, 4, e * 1.0, '%')]),
    O('o8', 'faisal', 'Make client websites fast', [K('Sites passing Core Web Vitals', 0, 6, e * 0.5, 'sites'), K('Organic traffic growth', 0, 30, e * 0.4, '%')]),
    O('o9', 'priya', 'Roll out STYL OPS HUB to the whole team', [K('Team members onboarded', 0, 11, 1, 'people'), K('Processes documented', 0, 5, 1, 'docs')], prev, [{ ts: periodRange(prev)[1] - 2 * DAY, user: 'priya', note: 'All 11 onboarded. Leave + OKR modules live.', progress: 1 }]),
  ];
  const L = (id, user, type, s, en, status, extra = {}) => {
    const start = dayOffset(s), end = dayOffset(en);
    return { key: 'leave:' + id, value: { id, user, type, start, end, half: false, days: workingDays(start, end, false) || 1, reason: '', status, createdAt: ago(Math.max(1, -s + 5)), updatedAt: ago(1), updatedBy: extra.decidedBy || user, comments: [], ...extra } };
  };
  const leaves = [
    L('l1', 'meera', 'casual', 0, 1, 'approved', { reason: 'Family function in Kochi', decidedBy: 'divya', decidedAt: ago(4), decisionNote: 'Approved — enjoy! Reels for Brew District moved to Thursday.' }),
    L('l2', 'faisal', 'sick', -1, -1, 'approved', { reason: 'Fever', decidedBy: 'divya', decidedAt: ago(1) }),
    L('l3', 'rohan', 'casual', 7, 9, 'pending', { reason: "Sister's wedding in Delhi", comments: [{ ts: ago(1), user: 'divya', text: 'Looks fine — can you hand over the Pixel Motors posters to Faisal before you go?' }, { ts: ago(0.8), user: 'rohan', text: 'Yes, will finish them by Friday and share the files.' }] }),
    L('l4', 'vikram', 'earned', 14, 18, 'pending', { reason: 'Annual vacation — Goa' }),
    L('l5', 'sneha', 'wfh', 1, 1, 'approved', { reason: 'Broadband installation at home', decidedBy: 'karthik', decidedAt: ago(2) }),
    L('l6', 'karthik', 'casual', -20, -19, 'approved', { reason: 'Personal work', decidedBy: 'arjun', decidedAt: ago(25) }),
    L('l7', 'rahul', 'casual', -10, -10, 'rejected', { reason: 'Bank work', decidedBy: 'karthik', decidedAt: ago(14), decisionNote: 'Vega closing call is that day — please pick another date.' }),
    L('l8', 'ananya', 'sick', -30, -29, 'approved', { reason: 'Migraine', decidedBy: 'divya', decidedAt: ago(30) }),
    L('l9', 'divya', 'earned', 21, 25, 'pending', { reason: 'Trip to Munnar with family' }),
  ];
  return [...members.map(m => ({ key: 'member:' + m.id, value: m })), ...okrs, ...leaves, { key: 'meta:v2', value: { ts: now } }];
}
function isLeadId(id) { const u = DEFAULT_TEAM.find(x => x.id === id); return !!u && u.role !== 'employee'; }

/* Sample work was written for an earlier demo team — move it onto the real STYL team. */
const SEED_ID_MAP = { arjun: 'finney', priya: 'samhitha', karthik: 'joel', divya: 'monisha', rahul: 'sooraj', sneha: 'jeyaseelan', vikram: 'dinesh', faisal: 'dinesh', ananya: 'sandhiya', rohan: 'lakshana', meera: 'mona' };
const SEED_NAME_MAP = { Arjun: 'Finney', Priya: 'Samhitha', Karthik: 'Joel', Divya: 'Monisha', Rahul: 'Sooraj', Sneha: 'Jeyaseelan', Vikram: 'Dinesh', Faisal: 'Dinesh', Ananya: 'Sandhiya', Rohan: 'Lakshana', Meera: 'Mona' };
const SEED_USER_FIELDS = new Set(['owner', 'assignee', 'createdBy', 'updatedBy', 'user', 'manager', 'approvedBy', 'decidedBy', 'reportsTo']);
function remapSeed(rows) {
  const walk = v => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const o = {};
      for (const [k, x] of Object.entries(v)) o[k] = SEED_USER_FIELDS.has(k) && typeof x === 'string' && SEED_ID_MAP[x] ? SEED_ID_MAP[x] : walk(x);
      return o;
    }
    return typeof v === 'string' ? v.replace(/\b(Arjun|Priya|Karthik|Divya|Rahul|Sneha|Vikram|Faisal|Ananya|Rohan|Meera)\b/g, m => SEED_NAME_MAP[m]) : v;
  };
  return rows.map(r => ({ key: r.key, value: walk(r.value) }));
}

/* ================= ROLES: who sees what ================= */
const teamIdsOf = uid => [uid, ...TEAM.filter(u => u.reportsTo === uid).map(u => u.id)];
const visibleDeals = () => (me && me.role === 'employee' ? Deals().filter(d => d.owner === me.id) : Deals());
const canSeeMoney = () => !!me && me.role !== 'employee';
function approverName(t) { const a = approverFor(t.assignee); return a ? a.name : 'your manager'; }

function roleTitle(view) {
  const base = VIEW_META[view] || VIEW_META.overview;
  let t = base[0], sub = base[1]();
  const r = me ? me.role : 'employee';
  if (view === 'overview') t = { admin: 'Company overview', manager: 'Team overview', employee: 'My dashboard' }[r];
  if (r === 'employee') {
    if (view === 'sales') { t = 'My deals'; sub = 'Your opportunities and follow-ups'; }
    if (view === 'tasks') sub = 'Your work, due dates and approvals';
    if (view === 'team') sub = 'Team directory and who is in today';
    if (view === 'clients') sub = 'Accounts you work on (fees are visible to managers)';
  }
  if (r === 'manager' && view === 'team') sub = 'Your team, profiles and sign-in activity';
  return [t, sub];
}
function applyRoleNav() {
  const btn = $('.nav-item[data-view="sales"]'); if (!btn || !me) return;
  const tn = [...btn.childNodes].find(n => n.nodeType === 3 && n.textContent.trim());
  if (tn) tn.textContent = me.role === 'employee' ? 'My deals' : 'Sales';
}

const ACCESS_ROWS = [
  ['Company revenue & retainers', { admin: 'Yes', manager: '—', employee: '—' }],
  ['Sales pipeline', { admin: 'Everyone', manager: 'Everyone', employee: 'Own deals' }],
  ['Client fees & ad budgets', { admin: 'Yes', manager: 'Yes', employee: '—' }],
  ['Add / edit clients', { admin: 'Yes', manager: 'Yes', employee: '—' }],
  ['Approve tasks', { admin: 'Everyone', manager: 'Own team', employee: '—' }],
  ['Approve leave', { admin: 'Everyone', manager: 'Own team', employee: '—' }],
  ['Set OKRs for others', { admin: 'Yes', manager: 'Yes', employee: 'Own only' }],
  ['Sign-in / sign-out log', { admin: 'Everyone', manager: 'Own team', employee: '—' }],
  ['Post announcements', { admin: 'Yes', manager: 'Yes', employee: '—' }],
  ['Add / remove team members', { admin: 'Yes', manager: '—', employee: '—' }],
];
function renderAccess() {
  $('#setAccessRole').innerHTML = `<span class="role-chip">${ROLE_LABEL[me.role]}</span>`;
  $('#setAccess').innerHTML = `<div class="access-list">${ACCESS_ROWS.map(([label, v]) => { const val = v[me.role]; return `<span>${label}</span><span class="${val === '—' ? 'no' : 'yes'}">${val === '—' ? 'No access' : val}</span>`; }).join('')}</div>`;
}

/* quick approve buttons on dashboards (task:<id> / leave:<id>) */
ACTIONS.quickApprove = arg => {
  const [type, id] = String(arg).split(':');
  if (type === 'task') { const t = DB.get('task:' + id); if (t && can.approve(t)) saveTaskStatus(t, 'done', { approvedBy: me.id, approvedAt: Date.now() }); return; }
  const l = getLeave(id);
  if (!l || !can.approveLeave(l)) return;
  calSync('leave', id, put('leave:' + id, { ...l, status: 'approved', decidedBy: me.id, decidedAt: Date.now(), updatedAt: Date.now(), updatedBy: me.id }));
  logAct(`approved ${firstName(l.user)}'s ${(LTYPE[l.type] || LTYPE.casual).label.toLowerCase()} (${leaveDates(l)})`, 'leave', { type: 'leave', id });
  toast('Leave approved', { tone: 'green', body: `${uname(l.user)} · ${leaveDates(l)}` });
  renderAll(true);
};
ACTIONS.scrollTo = arg => { const el = document.getElementById(arg); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

/* ================= ROLE DASHBOARDS ================= */
const card = (title, body, link = '', id = '') => `<div class="card"${id ? ` id="${id}"` : ''}><div class="card-head"><h3>${title}</h3>${link}</div>${body}</div>`;
const linkBtn = (label, attrs) => `<button class="link" ${attrs}>${label} &rarr;</button>`;
const muted = t => `<div class="muted" style="font-size:12.5px;padding:6px 0;">${t}</div>`;
function okrMiniRow(o) {
  const st = okrStatus(o);
  return `<div class="row click" data-okr="${o.id}">${avatar(o.owner, 'sm')}<div class="grow"><div class="title">${esc(o.objective)}</div><div class="kr-mini" style="margin-top:6px;"><span style="width:${Math.round(okrProgress(o) * 100)}%;background:${toneColor(st.tone)}"></span></div></div>${pill(st.label, st.tone)}<b style="min-width:40px;text-align:right;">${pct(okrProgress(o))}</b></div>`;
}
function activityRows(filterIds, n = 7) {
  const ev = Acts().filter(a => !filterIds || filterIds.includes(a.user)).slice(0, n);
  return ev.length ? `<div class="list">${ev.map(e => `<div class="row click" ${e.ref ? `data-ref='${esc(JSON.stringify(e.ref))}'` : `data-member="${esc(e.user)}"`}>${avatar(e.user, 'sm')}<div class="grow"><div class="title" style="font-weight:500;white-space:normal;"><b>${esc(firstName(e.user))}</b> ${esc(e.text)}</div></div><span class="time">${timeAgo(e.ts)}</span></div>`).join('')}</div>` : muted('No activity yet.');
}
function msgRows(channel, n = 4) {
  const list = Msgs().filter(m => !channel || m.channel === channel).slice(-n).reverse();
  return list.length ? `<div class="list">${list.map(m => `<div class="row click" data-go="messages">${avatar(m.user, 'sm')}<div class="grow"><div class="sub" style="color:var(--text);white-space:normal;"><b>${esc(firstName(m.user))}</b> ${fmtMsg(m.text)}</div></div><span class="time">${timeAgo(m.ts)}</span></div>`).join('')}</div>` : muted('Nothing posted yet.');
}

function renderRoleOverview() { return me.role === 'manager' ? renderManagerOverview() : renderEmployeeOverview(); }

function renderManagerOverview() {
  const team = TEAM.filter(u => u.reportsTo === me.id);
  const ids = teamIdsOf(me.id);
  const tasks = Tasks();
  const teamOpen = tasks.filter(t => ids.includes(t.assignee) && t.status !== 'done');
  const overdue = teamOpen.filter(t => t.due && t.due < today() && t.status !== 'review');
  const taskAppr = tasks.filter(t => t.status === 'review' && can.approve(t));
  const leaveAppr = Leaves().filter(l => l.status === 'pending' && can.approveLeave(l));
  const nAppr = taskAppr.length + leaveAppr.length;
  const away = leavesOn(today(), false).filter(l => ids.includes(l.user));
  const per = currentPeriod();
  const tokrs = Okrs().filter(o => o.period === per && ids.includes(o.owner));
  const okrAvg = tokrs.length ? tokrs.reduce((a, o) => a + okrProgress(o), 0) / tokrs.length : 0;
  const deals = Deals().filter(d => ids.includes(d.owner) && OPEN_STAGES.includes(d.stage));
  const soon = teamOpen.filter(t => t.due && t.due <= dayOffset(7)).sort((a, b) => (a.due < b.due ? -1 : 1)).slice(0, 7);
  $('#helloSub').textContent = `${nAppr} approval${nAppr === 1 ? '' : 's'} waiting · ${team.length} people report to you · ${away.length ? away.length + ' out today' : 'everyone is in today'}`;

  const apprRows = [
    ...taskAppr.map(t => `<div class="row click approve-row" data-task="${t.id}">${avatar(t.assignee, 'sm')}<div class="grow"><div class="title">${esc(t.title)}</div><div class="sub">Task · ${esc(firstName(t.assignee))} · submitted ${timeAgo(t.submittedAt || t.updatedAt)}</div></div><button class="btn btn-success" data-action="quickApprove" data-arg="task:${t.id}">Approve</button></div>`),
    ...leaveAppr.map(l => `<div class="row click approve-row" data-leave="${l.id}">${avatar(l.user, 'sm')}<div class="grow"><div class="title">${esc(firstName(l.user))} · ${esc((LTYPE[l.type] || LTYPE.casual).label)}</div><div class="sub">Leave · ${leaveDates(l)} · ${fmtDays(l.days)} day${+l.days === 1 ? '' : 's'}</div></div><button class="btn btn-success" data-action="quickApprove" data-arg="leave:${l.id}">Approve</button></div>`),
  ];
  const teamRows = team.map(u => {
    const ot = tasks.filter(t => t.assignee === u.id && t.status !== 'done');
    const od = ot.filter(t => t.due && t.due < today() && t.status !== 'review').length;
    return `<div class="row click" data-member="${u.id}">${avatar(u.id, '', true)}<div class="grow"><div class="title">${esc(u.name)}</div><div class="sub">${awayTag(u.id) || presenceText(u.id)}</div></div><span class="tag">${ot.length} open</span>${od ? `<span class="due over">${od} overdue</span>` : ''}</div>`;
  }).join('');

  $('#ovRole').innerHTML = `
    <div class="grid kpis">
      ${kpi('Team open tasks', teamOpen.length, overdue.length ? `<span class="down">${overdue.length} overdue</span>` : 'Nothing overdue', 'check', overdue.length ? 'red' : 'accent', presetAttr('tasks', { taskScope: 'team' }))}
      ${kpi('Awaiting your approval', nAppr, `${taskAppr.length} task${taskAppr.length === 1 ? '' : 's'} · ${leaveAppr.length} leave`, 'shield', nAppr ? 'orange' : 'green', 'data-action="scrollTo" data-arg="ovApprovals"')}
      ${kpi('Out of office today', away.length, away.length ? away.map(l => firstName(l.user)).join(', ') : 'Whole team is in', 'plane', 'teal', 'data-action="awayToday"')}
      ${kpi('Team OKRs', tokrs.length ? pct(okrAvg) : '—', `${tokrs.length} objective${tokrs.length === 1 ? '' : 's'} · ${per}`, 'target', 'accent', presetAttr('okrs', {}))}
      ${kpi('Team pipeline', inrShort(sumValue(deals)), `${deals.length} open deal${deals.length === 1 ? '' : 's'}`, 'trend', 'blue', presetAttr('sales', { salesMode: 'board' }))}
    </div>
    <div class="grid cols-2" style="margin-bottom:16px;">
      ${card('Approvals', apprRows.length ? `<div class="list">${apprRows.join('')}</div>` : emptyBox('✅', 'Nothing waiting for you. Nice.'), linkBtn('All', presetAttr('tasks', { taskScope: 'approval' })), 'ovApprovals')}
      ${card(`My team · ${team.length}`, team.length ? `<div class="list">${teamRows}</div>` : muted('Nobody reports to you yet.'), linkBtn('Team', 'data-go="team"'))}
    </div>
    <div class="grid cols-2" style="margin-bottom:16px;">
      ${card('Due this week', soon.length ? soon.map(taskRow).join('') : emptyBox('🎉', 'No team deadlines in the next 7 days.'), linkBtn('Team tasks', presetAttr('tasks', { taskScope: 'team' })))}
      ${card(`Team OKRs · ${per}`, tokrs.length ? `<div class="list">${tokrs.map(okrMiniRow).join('')}</div>` : emptyBox('🎯', 'No team objectives this quarter.'), linkBtn('OKRs', 'data-go="okrs"'))}
    </div>
    <div class="grid cols-2">
      ${card('Team activity', activityRows(ids))}
      ${card('Latest messages', msgRows(null), linkBtn('Open chat', 'data-go="messages"'))}
    </div>`;
}

function renderEmployeeOverview() {
  const mine = Tasks().filter(t => t.assignee === me.id && t.status !== 'done');
  const dueToday = mine.filter(t => t.due === today()).length;
  const overdue = mine.filter(t => t.due && t.due < today() && t.status !== 'review').length;
  const waiting = mine.filter(t => t.status === 'review').length;
  const year = new Date().getFullYear(), bal = leaveBalance(me.id, year);
  const per = currentPeriod();
  const myOkrs = Okrs().filter(o => o.owner === me.id && o.period === per);
  const okrAvg = myOkrs.length ? myOkrs.reduce((a, o) => a + okrProgress(o), 0) / myOkrs.length : null;
  const deals = Deals().filter(d => d.owner === me.id && OPEN_STAGES.includes(d.stage));
  const upcoming = Leaves().filter(l => l.user === me.id && l.end >= today() && (l.status === 'approved' || l.status === 'pending')).sort((a, b) => (a.start < b.start ? -1 : 1));
  const mgr = USER[me.reportsTo];
  const mates = TEAM.filter(u => u.reportsTo && u.reportsTo === me.reportsTo && u.id !== me.id);
  const order = { progress: 0, todo: 1, review: 2 };
  const list = mine.slice().sort((a, b) => (order[a.status] - order[b.status]) || ((a.due || '9') < (b.due || '9') ? -1 : 1)).slice(0, 6);
  $('#helloSub').textContent = `You have ${mine.length} open task${mine.length === 1 ? '' : 's'}${dueToday ? `, ${dueToday} due today` : ''}${overdue ? ` and ${overdue} overdue` : ''}.`;

  $('#ovRole').innerHTML = `
    <div class="grid kpis">
      ${kpi('My open tasks', mine.length, waiting ? `${waiting} waiting for approval` : `${mine.filter(t => t.status === 'progress').length} in progress`, 'check', 'accent', presetAttr('tasks', { taskScope: 'mine' }))}
      ${kpi('Due today', dueToday, 'Assigned to you', 'clock', dueToday ? 'orange' : 'green', presetAttr('tasks', { taskScope: 'mine', taskDue: 'today' }))}
      ${kpi('Overdue', overdue, overdue ? '<span class="down">Needs attention</span>' : 'All on time', 'alert', overdue ? 'red' : 'green', presetAttr('tasks', { taskScope: 'mine', taskDue: 'overdue' }))}
      ${kpi('Casual leave left', fmtDays(bal.casual.left), `Sick ${fmtDays(bal.sick.left)} · Earned ${fmtDays(bal.earned.left)}`, 'calendar', 'blue', presetAttr('leave', { leaveTab: 'mine' }))}
      ${kpi('My OKRs', okrAvg === null ? '—' : pct(okrAvg), myOkrs.length ? `${myOkrs.length} objective${myOkrs.length === 1 ? '' : 's'} · ${per}` : 'Set your first objective', 'target', 'accent', presetAttr('okrs', { okrOwner: me.id }))}
    </div>
    <div class="grid cols-2" style="margin-bottom:16px;">
      ${card('My tasks', list.length ? list.map(taskRow).join('') + `<div class="muted" style="font-size:12px;margin-top:4px;">Tick the box to start → submit → your manager approves.</div>` : emptyBox('🎉', "You're all caught up."), linkBtn('All my tasks', presetAttr('tasks', { taskScope: 'mine' })))}
      ${card('Announcements', msgRows('announcements', 3), linkBtn('Open chat', 'data-go="messages"'))}
    </div>
    <div class="grid cols-2" style="margin-bottom:16px;">
      ${card(`My OKRs · ${per}`, (myOkrs.length ? `<div class="list">${myOkrs.map(okrMiniRow).join('')}</div>` : emptyBox('🎯', 'No objectives yet this quarter.')) + '<div style="margin-top:10px;"><button class="btn btn-ghost btn-sm" data-action="newOkr">+ New objective</button></div>', linkBtn('OKRs', presetAttr('okrs', { okrOwner: me.id })))}
      ${card('My leave', balanceHtml(me.id, year, true) + `<div class="section-title">Upcoming <span>${upcoming.length}</span></div>${upcoming.length ? `<div class="list">${upcoming.map(leaveRow).join('')}</div>` : muted('No leave planned.')}<div style="margin-top:10px;"><button class="btn btn-primary btn-sm" data-action="newLeave">Request leave</button></div>`, linkBtn('Leave', presetAttr('leave', { leaveTab: 'mine' })))}
    </div>
    <div class="grid cols-2">
      ${deals.length ? card('My deals', `<div class="list">${deals.map(dealRow).join('')}</div>`, linkBtn('My deals', presetAttr('sales', { salesMode: 'list' }))) : card('Recent activity', activityRows(null, 6))}
      ${card('My team', `${mgr ? `<div class="row click" data-member="${mgr.id}">${avatar(mgr.id, '', true)}<div class="grow"><div class="title">${esc(mgr.name)} <span class="role ${mgr.role}">${ROLE_LABEL[mgr.role]}</span></div><div class="sub">Your manager · ${awayTag(mgr.id) || presenceText(mgr.id)}</div></div></div>` : ''}
        ${mates.map(u => `<div class="row click" data-member="${u.id}">${avatar(u.id, '', true)}<div class="grow"><div class="title">${esc(u.name)}</div><div class="sub">${awayTag(u.id) || presenceText(u.id)}</div></div></div>`).join('') || muted('No teammates listed yet.')}`, linkBtn('Directory', 'data-go="team"'))}
    </div>`;
}

/* ================= ADMIN: remove a member ================= */
function removeMember(id) {
  const u = USER[id]; if (!u || !can.manageTeam() || id === me.id) return;
  if (u.role === 'admin' && TEAM.filter(x => x.role === 'admin').length <= 1) return toast('Keep at least one admin', { tone: 'red' });
  const heir = USER[u.reportsTo] && USER[u.reportsTo].active !== false ? USER[u.reportsTo] : me;
  const openTasks = Tasks().filter(t => t.assignee === id && t.status !== 'done');
  const openDeals = Deals().filter(d => d.owner === id && OPEN_STAGES.includes(d.stage));
  const pendingLeave = Leaves().filter(l => l.user === id && l.status === 'pending');
  confirmBox(`Remove ${u.name} from the team?`,
    `They will be signed out and removed from the team list. ${openTasks.length} open task(s) and ${openDeals.length} open deal(s) move to ${heir.name}; ${pendingLeave.length} pending leave request(s) are cancelled. Past activity keeps their name.`,
    'Remove member', () => {
      const ts = Date.now();
      openTasks.forEach(t => put('task:' + t.id, { ...t, assignee: heir.id, updatedAt: ts, updatedBy: me.id }));
      openDeals.forEach(d => put('deal:' + d.id, { ...d, owner: heir.id, updatedAt: ts, updatedBy: me.id }));
      pendingLeave.forEach(l => put('leave:' + l.id, { ...l, status: 'cancelled', decisionNote: 'Member removed from the team', updatedAt: ts, updatedBy: me.id }));
      TEAM.filter(x => x.reportsTo === id).forEach(x => put('member:' + x.id, { ...x, reportsTo: u.reportsTo || '', updatedAt: ts, updatedBy: me.id }));
      put('member:' + id, { ...u, active: false, removed: true, removedAt: ts, removedBy: me.id, updatedAt: ts, updatedBy: me.id });
      refreshTeam(); setupFilters();
      logAct(`removed ${u.name} from the team`, 'member', { type: 'member', id });
      toast(`${u.name} removed`, { tone: 'orange', body: openTasks.length + openDeals.length ? `Their open work moved to ${heir.name}` : '' });
      closeAllModals(); renderAll(true);
    }, true);
}

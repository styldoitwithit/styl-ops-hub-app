/* =====================================================================
   STYL OPS HUB — meetings.js
   Meetings (schedule / edit / cancel) + Google Calendar sync for
   meetings, approved leave and sales follow-up calls.
   Loaded after features.js and shares its globals.
   ===================================================================== */
'use strict';

/* ================= GOOGLE CALENDAR SYNC =================
   After an item is saved, the server puts it on the shared "STYL OPS HUB" Google Calendar
   (or removes it). The browser only says which item changed; the server reads it itself. */
function calSync(kind, id, afterWrite) {
  if (Store.mode !== 'cloud' || Store.backend !== 'supabase') return;
  Promise.resolve(afterWrite)
    .then(() => AUTH.api('calendar', { type: 'sync', kind, id }, { auth: true }))
    .catch(e => console.warn('calendar sync', kind, id, e && e.message));
}

/* ================= MEETINGS ================= */
const Meets = () => col('meet:');
let meetTab = 'upcoming';
const MEET_DURATIONS = [15, 30, 45, 60, 90, 120, 180];
const fmtDur = m => m < 60 ? `${m} min` : `${m / 60 === Math.floor(m / 60) ? m / 60 : (m / 60).toFixed(1)} hr`;
const fmtHm = hm => { if (!hm) return ''; const [h, m] = hm.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
// when the meeting ends, as a local timestamp (handles meetings that run past midnight)
const meetEndTs = m => new Date(`${m.date}T${m.time || '00:00'}:00`).getTime() + (Number(m.duration) || 30) * 60000;
const meetVisible = m => isLead(me) || m.createdBy === me.id || (m.people || []).includes(me.id);
const canEditMeet = m => !m || m.createdBy === me.id || isLead(me);
const meetIsPast = m => meetEndTs(m) <= Date.now();

function renderMeetings() {
  $$('#meetTab button').forEach(b => b.classList.toggle('on', b.dataset.t === meetTab));
  const all = Meets().filter(meetVisible);
  const list = all.filter(m => (meetTab === 'past') === (meetIsPast(m) || m.status === 'cancelled'))
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time) * (meetTab === 'past' ? -1 : 1));
  const body = $('#meetBody');
  if (!list.length) {
    body.innerHTML = `<div class="card">${emptyBox('🕒', meetTab === 'past' ? 'No past meetings yet.' : 'No upcoming meetings. Tap <b>Schedule meeting</b> to add one — it goes straight to the team Google Calendar.')}</div>`;
    return;
  }
  const groups = {};
  list.forEach(m => { (groups[m.date] = groups[m.date] || []).push(m); });
  body.innerHTML = Object.entries(groups).map(([date, ms]) => {
    const rel = date === today() ? 'Today · ' : date === dayOffset(1) ? 'Tomorrow · ' : '';
    return `<div class="section-title">${rel}${fmtDateLong(date)} <span>${ms.length}</span></div>
      <div class="card" style="padding:6px 12px;"><div class="list">${ms.map(m => `
        <div class="row click" data-meet="${esc(m.id)}">
          <div style="min-width:74px;font-weight:700;font-size:13px;">${fmtHm(m.time)}<div class="muted" style="font-weight:500;font-size:11.5px;">${fmtDur(Number(m.duration) || 30)}</div></div>
          <div class="grow"><div class="title" style="${m.status === 'cancelled' ? 'text-decoration:line-through;opacity:.6' : ''}">${esc(m.title)}</div>
            <div class="sub">${[m.client ? esc(m.client) : '', (m.people || []).map(uname).map(esc).join(', ')].filter(Boolean).join(' · ') || 'No one added'}</div></div>
          ${m.status === 'cancelled' ? pill('Cancelled', 'red') : m.link ? `<span class="tag">Online</span>` : m.place ? `<span class="tag">${esc(m.place.slice(0, 18))}</span>` : ''}
        </div>`).join('')}</div></div>`;
  }).join('');
}

function openMeeting(id, prefill) {
  const m = id ? DB.get('meet:' + id) : null;
  if (id && !m) return;
  const editable = canEditMeet(m) && (!m || m.status !== 'cancelled');
  const dis = editable ? '' : 'disabled';
  const v = m || { title: '', date: today(), time: nextHalfHour(), duration: 30, people: [me.id], client: '', link: '', place: '', notes: '', ...(prefill || {}) };
  const people = TEAM.filter(u => u.active !== false && !u.removed);
  const clientNames = [...new Set(col('client:').map(c => c.name).concat(col('deal:').map(d => d.company)).filter(Boolean))].sort();
  const bodyHtml = `
    <div class="form-grid">
      ${field('Title *', `<input class="input" name="title" maxlength="150" value="${esc(v.title)}" placeholder="e.g. Proposal review with Lotus Interiors" ${dis}>`, true)}
      ${field('Date *', `<input class="input" name="date" type="date" value="${esc(v.date)}" ${dis}>`)}
      ${field('Start time *', `<input class="input" name="time" type="time" value="${esc(v.time)}" ${dis}>`)}
      ${field('Duration', `<select class="select" name="duration" ${dis}>${optList(MEET_DURATIONS.map(n => ({ v: n, l: fmtDur(n) })), v.duration)}</select>`)}
      ${field('Client / company', `<input class="input" name="client" list="meetClients" maxlength="120" value="${esc(v.client)}" placeholder="Optional" ${dis}><datalist id="meetClients">${clientNames.map(n => `<option value="${esc(n)}">`).join('')}</datalist>`)}
      ${field('Team members', `<div class="chips">${people.map(u => `<label class="chip-check ${(v.people || []).includes(u.id) ? 'on' : ''}"><input type="checkbox" name="people" value="${esc(u.id)}" ${(v.people || []).includes(u.id) ? 'checked' : ''} ${dis}>${esc(u.name)}</label>`).join('')}</div>`, true)}
      ${field('Meeting link', `<input class="input" name="link" type="url" maxlength="300" value="${esc(v.link)}" placeholder="Google Meet / Zoom link (optional)" ${dis}>`)}
      ${field('Place', `<input class="input" name="place" maxlength="120" value="${esc(v.place)}" placeholder="Office, client site… (optional)" ${dis}>`)}
      ${field('Agenda / notes', `<textarea class="textarea" name="notes" maxlength="1500" placeholder="What will you discuss?" ${dis}>${esc(v.notes)}</textarea>`, true)}
    </div>
    ${m ? `<p class="muted" style="font-size:12px;margin:0;">Scheduled by ${esc(uname(m.createdBy))} · ${fmtDateLong(ymd(new Date(m.createdAt)))}${m.status === 'cancelled' ? ' · <b>Cancelled</b>' : ''}</p>` : `<p class="muted" style="font-size:12px;margin:0;">Saved meetings appear on the team's Google Calendar, and the people you add get a notification.</p>`}`;
  const foot = `${m && editable ? '<button class="btn btn-danger left" data-cancel>Cancel meeting</button>' : ''}${m && m.status === 'cancelled' && me.role === 'admin' ? '<button class="btn btn-danger left" data-del>Delete</button>' : ''}<button class="btn btn-ghost" data-close>${editable ? 'Close' : 'Close'}</button>${editable ? `<button class="btn btn-primary" data-save>${m ? 'Save changes' : 'Schedule'}</button>` : ''}`;
  openModal({
    title: m ? m.title : 'Schedule meeting', body: bodyHtml, foot,
    onMount: (w, close) => {
      const sv = w.querySelector('[data-save]');
      if (sv) sv.addEventListener('click', () => {
        const f = formVals(w);
        const bad = n => { w.querySelector(`[name=${n}]`).classList.add('err'); };
        if (!f.title) { bad('title'); return toast('Give the meeting a title', { tone: 'red' }); }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) { bad('date'); return toast('Pick a date', { tone: 'red' }); }
        if (!/^\d{2}:\d{2}$/.test(f.time)) { bad('time'); return toast('Pick a start time', { tone: 'red' }); }
        if (f.link && !/^https:\/\/\S+$/i.test(f.link)) { bad('link'); return toast('The meeting link must start with https://', { tone: 'red' }); }
        const ts = Date.now();
        const nm = { ...(m || { id: uid(), createdAt: ts, createdBy: me.id, status: 'scheduled' }),
          title: f.title, date: f.date, time: f.time, duration: Number(f.duration) || 30, client: f.client, people: f.people || [],
          link: f.link, place: f.place, notes: f.notes, updatedAt: ts, updatedBy: me.id };
        calSync('meet', nm.id, put('meet:' + nm.id, nm));
        logAct(`${m ? 'updated' : 'scheduled'} meeting "${nm.title}" · ${fmtDate(nm.date)} ${fmtHm(nm.time)}`, 'meeting', { type: 'meet', id: nm.id });
        const newPeople = nm.people.filter(p => p !== me.id && !(m && (m.people || []).includes(p)));
        if (newPeople.length) AUTH.relay('meeting', newPeople, '📅 New meeting', `${nm.title} · ${fmtDate(nm.date)} ${fmtHm(nm.time)}`, '/#/meetings');
        toast(m ? 'Meeting updated' : 'Meeting scheduled', { tone: 'green', body: `${fmtDateLong(nm.date)} · ${fmtHm(nm.time)}` });
        close(); renderAll(true);
      });
      const cn = w.querySelector('[data-cancel]');
      if (cn) cn.addEventListener('click', () => confirmBox('Cancel this meeting?', `"${m.title}" will be removed from the team Google Calendar and the people in it will be told.`, 'Cancel meeting', () => {
        const nm = { ...m, status: 'cancelled', updatedAt: Date.now(), updatedBy: me.id };
        calSync('meet', m.id, put('meet:' + m.id, nm));
        logAct(`cancelled meeting "${m.title}"`, 'meeting', { type: 'meet', id: m.id });
        const others = (m.people || []).filter(p => p !== me.id);
        if (others.length) AUTH.relay('meeting', others, 'Meeting cancelled', `${m.title} · ${fmtDate(m.date)} ${fmtHm(m.time)}`, '/#/meetings');
        toast('Meeting cancelled', { tone: 'orange' }); close(); renderAll(true);
      }, true));
      const dl = w.querySelector('[data-del]');
      if (dl) dl.addEventListener('click', () => confirmBox('Delete this meeting?', 'It will be removed for everyone.', 'Delete', () => {
        calSync('meet', m.id, remove('meet:' + m.id)); toast('Meeting deleted'); close(); renderAll(true);
      }, true));
    },
  });
}
function nextHalfHour() { const d = new Date(Date.now() + 30 * 60000); d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0); return d.toTimeString().slice(0, 5); }

/* ================= SETTINGS: Google Calendar row (admins) ================= */
async function renderCalendarSetting() {
  const row = $('#setCalRow'); if (!row) return;
  row.classList.toggle('hidden', !(me && me.role === 'admin'));
  if (!me || me.role !== 'admin' || Store.mode !== 'cloud') return;
  const st = $('#setCalState');
  try {
    const r = await AUTH.api('calendar', { type: 'status' }, { auth: true });
    st.textContent = r.connected ? 'Connected — meetings, approved leave and follow-up calls go to the team calendar' : 'Not connected yet — see SETUP.md (Google Calendar)';
    $('#setCalSync').disabled = !r.connected;
  } catch (e) { st.textContent = 'Could not check: ' + e.message; }
}

/* ================= WIRING ================= */
(function bindMeetings() {
  ACTIONS.newMeeting = () => openMeeting(null);
  $('#meetTab').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; meetTab = b.dataset.t; renderMeetings(); });
  $('#meetBody').addEventListener('click', e => { const r = e.target.closest('[data-meet]'); if (r) openMeeting(r.dataset.meet); });
  const sync = $('#setCalSync');
  if (sync) sync.addEventListener('click', async () => {
    sync.disabled = true;
    try {
      const r = await AUTH.api('calendar', { type: 'sync_all' }, { auth: true });
      toast(r.connected ? `Sent ${r.done} item${r.done === 1 ? '' : 's'} to Google Calendar` : 'Google Calendar is not connected yet', { tone: r.failed ? 'orange' : 'green', body: r.failed ? `${r.failed} failed — try again` : '' });
    } catch (e) { toast('Calendar sync failed', { tone: 'red', body: e.message }); }
    finally { sync.disabled = false; }
  });
})();

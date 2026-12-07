/* =====================================================================
   STYL OPS HUB — sign-in, accounts and phone notifications
   - Personal logins: Employee ID + password (Supabase Auth, checked on the server)
   - The server functions live in netlify/functions (reached at /api/...)
   - Loaded before app.js; app.js uses the global AUTH object.
   ===================================================================== */
'use strict';

const AUTH_CONFIG = {
  sbUrl: 'https://ntdfmyvqcmwdtqdsdgao.supabase.co',
  sbKey: 'sb_publishable_FFnyRMsYs6UwB_vK0yg74A_Qwy7KxrU',
  // public half of the Web Push key pair (the private half is a Netlify environment variable)
  vapidPublicKey: 'BMeT45p-6LqfgcdZ3H5BGWsL0H_uuApWKZK3xsADHeSOBrJ5-qsPWX0A-MhWC56K7hLdqeIWHH76Q23A4aq7g3Q',
};

const AUTH = (() => {
  // What kind of email link opened the app? Read it before Supabase consumes the URL.
  const linkInfo = (() => {
    const p = new URLSearchParams(location.hash.replace(/^#/, ''));
    return {
      type: p.get('type'),                                   // 'recovery' | 'signup' | 'magiclink' | null
      error: p.get('error_description') ? p.get('error_description').replace(/\+/g, ' ') : null,
      hasToken: p.has('access_token'),
    };
  })();

  const sb = window.supabase.createClient(AUTH_CONFIG.sbUrl, AUTH_CONFIG.sbKey, {
    auth: { flowType: 'implicit', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'styl-hub-auth' },
  });

  const state = { token: null, user: null, account: null, onSignedOut: null, onRecovery: null };

  sb.auth.onAuthStateChange((event, session) => {
    state.token = session ? session.access_token : null;
    state.user = session ? session.user : null;
    if (event === 'SIGNED_OUT' && typeof state.onSignedOut === 'function') state.onSignedOut();
    if (event === 'PASSWORD_RECOVERY' && typeof state.onRecovery === 'function') state.onRecovery();
  });

  // Wait for Supabase to load any saved session (or one from an email link), then tidy the URL.
  async function ready() {
    const { data } = await sb.auth.getSession();
    const s = data && data.session;
    state.token = s ? s.access_token : null;
    state.user = s ? s.user : null;
    if (linkInfo.hasToken || linkInfo.error) history.replaceState(null, '', location.pathname + location.search);
    return s || null;
  }

  // Call one of our server functions.
  async function api(name, body, { auth = false } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (auth) {
      const { data } = await sb.auth.getSession();
      if (!data.session) throw new Error('Please log in again.');
      headers.Authorization = 'Bearer ' + data.session.access_token;
    }
    let r;
    try { r = await fetch('/api/' + name, { method: 'POST', headers, body: JSON.stringify(body || {}), credentials: 'same-origin' }); }
    catch (e) { throw new Error("Can't reach the server. Check your internet connection."); }
    let out = {};
    try { out = await r.json(); } catch (e) { /* not JSON */ }
    if (!r.ok) throw new Error(out.error || (r.status === 404 ? "Sign-in isn't set up on the server yet. Please contact your admin." : 'Something went wrong. Please try again.'));
    return out;
  }

  async function login(employeeId, password) {
    const out = await api('login', { employee_id: employeeId, password });
    const { error } = await sb.auth.setSession({ access_token: out.session.access_token, refresh_token: out.session.refresh_token });
    if (error) throw new Error('Could not start your session. Please try again.');
    await ready();
  }

  // This person's link to the team (Employee ID + member id). Readable only by themselves.
  async function loadAccount() {
    if (!state.user) return null;
    const { data, error } = await sb.from('hub_accounts').select('employee_id, member_id, email, is_developer').eq('user_id', state.user.id).maybeSingle();
    if (error) throw new Error(error.message);
    state.account = data || null;
    return state.account;
  }

  async function signOut() {
    try { await disablePush(); } catch (e) { /* ignore */ }
    try { await api('notify', { type: 'logout' }, { auth: true }); } catch (e) { /* ignore */ }
    const cb = state.onSignedOut; state.onSignedOut = null;   // we handle the UI ourselves
    await sb.auth.signOut().catch(() => {});
    try { localStorage.removeItem('styl-hub-auth'); } catch (e) { /* ignore */ }
    state.token = null; state.user = null; state.account = null;
    state.onSignedOut = cb;
  }

  async function updatePassword(newPassword) {
    const { error } = await sb.auth.updateUser({ password: newPassword });
    if (error) {
      if (/different from the old/i.test(error.message)) throw new Error('Choose a password different from your current one.');
      if (/weak|pwned|leaked/i.test(error.message)) throw new Error('That password is too easy to guess or has appeared in a data leak. Choose another.');
      throw new Error(error.message || 'Could not change the password.');
    }
    api('notify', { type: 'password_changed' }, { auth: true }).catch(() => {});
  }

  // Check the current password, then change it.
  async function changePassword(current, next) {
    if (!state.user || !state.user.email) throw new Error('Please log in again.');
    const { error } = await sb.auth.signInWithPassword({ email: state.user.email, password: current });
    if (error) throw new Error('Your current password is not correct.');
    await updatePassword(next);
  }

  // ── Phone notifications (Web Push) ─────────────────────────
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && location.protocol === 'https:';
  function b64ToBytes(s) {
    const pad = '='.repeat((4 - (s.length % 4)) % 4);
    const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, c => c.charCodeAt(0));
  }
  async function pushState() {
    if (!pushSupported()) return 'unsupported';
    if (Notification.permission === 'denied') return 'blocked';
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    return sub && Notification.permission === 'granted' ? 'on' : 'off';
  }
  async function enablePush() {
    if (!pushSupported()) throw new Error(/iPhone|iPad/i.test(navigator.userAgent) ? 'On iPhone, add the app to your Home Screen first (Share → Add to Home Screen), then open it from there.' : 'Notifications are not supported in this browser.');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Notifications are blocked. Allow them for this site in your browser or phone settings.');
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(AUTH_CONFIG.vapidPublicKey) });
    await api('notify', { type: 'subscribe', subscription: sub.toJSON() }, { auth: true });
  }
  async function disablePush() {
    if (!pushSupported()) return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if (!sub) return;
    if (state.user) await sb.from('hub_push_subscriptions').delete().eq('endpoint', sub.endpoint).then(() => {}, () => {});
    await sub.unsubscribe().catch(() => {});
  }
  const testPush = () => api('notify', { type: 'test' }, { auth: true });

  // Tell teammates' phones about something (task assigned, @mention, announcement). Fire-and-forget.
  function relay(kind, to, title, body, url) {
    if (!state.user) return;
    api('notify', { type: 'relay', kind, to, title, body, url }, { auth: true }).catch(() => {});
  }

  return {
    sb, linkInfo, ready, api, login, loadAccount, signOut, updatePassword, changePassword,
    pushSupported, pushState, enablePush, disablePush, testPush, relay,
    get token() { return state.token; },
    get user() { return state.user; },
    get account() { return state.account; },
    set onSignedOut(fn) { state.onSignedOut = fn; },
    set onRecovery(fn) { state.onRecovery = fn; },
  };
})();

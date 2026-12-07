// POST /api/delete-account  { password }   (signed-in; required by Google Play)
// Deletes the person's login (their Employee ID can sign up again later). Their work in the
// team workspace — tasks, deals, messages — stays, because it belongs to the company.
"use strict";
const L = require("../../server/lib");

exports.handler = L.handler(async ({ headers, body, ip, ua }) => {
  const { user } = await L.requireUser(headers);
  const password = body.password;
  if (typeof password !== "string" || !password || password.length > 72) throw new L.HttpError(400, "Enter your password to confirm.");

  const check = await L.gotrue("token", { query: "?grant_type=password", body: { email: user.email, password } });
  if (!check.ok) throw new L.HttpError(401, "That password is not correct.");

  const acct = await L.accountByUserId(user.id);
  if (user.user_metadata?.app === "styl-ops-hub") {
    // login created by this app: delete it completely (hub_accounts + devices are removed with it)
    const r = await L.gotrue(`admin/users/${encodeURIComponent(user.id)}`, { method: "DELETE", admin: true });
    if (!r.ok) {
      console.error("delete user failed", r.status, JSON.stringify(r.data || {}).slice(0, 300));
      throw new Error("delete failed");
    }
  } else {
    // login shared with the main STYL web app (e.g. Google sign-in): only unlink it from this app
    await L.rest(`hub_push_subscriptions?user_id=eq.${L.enc(user.id)}`, { method: "DELETE" });
    await L.rest(`hub_accounts?user_id=eq.${L.enc(user.id)}`, { method: "DELETE" });
  }
  await L.logEvent("account_deleted", { employee_id: acct?.employee_id || null, user_id: user.id, ip, ua });
  return { ok: true };
});

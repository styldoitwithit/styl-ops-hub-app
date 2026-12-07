// POST /api/login  { employee_id, password }  ->  { session }
// The Employee ID is mapped to the account email on the server, so emails are never exposed.
// Lockout: 5 failed tries per Employee ID, or 20 per network, within 15 minutes.
"use strict";
const L = require("../../server/lib");

const GENERIC = "Invalid Employee ID or password.";

exports.handler = L.handler(async ({ body, ip, ua }) => {
  const employeeId = L.normEmployeeId(body.employee_id);
  const password = body.password;
  if (!employeeId || typeof password !== "string" || !password || password.length > 72) {
    throw new L.HttpError(400, "Enter your Employee ID and password.");
  }

  const [empFails, ipFails] = await Promise.all([
    L.countEvents({ event: "login_failed", field: "employee_id", value: employeeId, minutes: 15 }),
    L.countEvents({ event: "login_failed", field: "ip", value: ip, minutes: 15 }),
  ]);
  if (empFails >= 5) {
    await L.logEvent("login_locked", { employee_id: employeeId, ip, ua, detail: "employee lockout" });
    throw new L.HttpError(429, "Too many failed attempts. Wait 15 minutes, or use “Forgot password”.");
  }
  if (ipFails >= 20) {
    await L.logEvent("login_locked", { employee_id: employeeId, ip, ua, detail: "network lockout" });
    throw new L.HttpError(429, "Too many attempts from this network. Please try again later.");
  }

  const acct = await L.accountByEmployeeId(employeeId);
  const fail = async (detail) => {
    await L.logEvent("login_failed", { employee_id: employeeId, user_id: acct?.user_id || null, ip, ua, detail });
    throw new L.HttpError(401, GENERIC);
  };
  if (!acct) {
    await L.sleep(350); // similar timing whether or not the ID exists
    return fail("unknown employee id");
  }

  const r = await L.gotrue("token", { query: "?grant_type=password", body: { email: acct.email, password } });
  if (!r.ok) {
    if (/not.?confirmed/i.test(JSON.stringify(r.data || {}))) {
      await L.logEvent("login_failed", { employee_id: employeeId, user_id: acct.user_id, ip, ua, detail: "email not confirmed" });
      throw new L.HttpError(403, "Please confirm your email first — open the link we emailed you.");
    }
    return fail(r.data?.error_code || r.data?.error || "bad password");
  }

  // Deactivated / removed on the Team page → no access, even with the right password.
  const member = await L.memberById(acct.member_id);
  if (!L.memberActive(member)) {
    await L.logEvent("login_failed", { employee_id: employeeId, user_id: acct.user_id, ip, ua, detail: "member deactivated" });
    throw new L.HttpError(403, "This account has been deactivated. Please contact an admin.");
  }

  await Promise.all([
    L.logEvent("login_success", { employee_id: employeeId, user_id: acct.user_id, ip, ua }),
    L.rest(`hub_accounts?user_id=eq.${L.enc(acct.user_id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: { last_login_at: new Date().toISOString() },
    }).catch((e) => console.error(e.message)),
    L.pushToUser(acct.user_id, {
      title: "New sign-in to STYL OPS HUB",
      body: `Your account was used to sign in on ${L.device(ua)}. Not you? Change your password now.`,
      url: "/#/settings",
      tag: "login",
    }).catch((e) => console.error(e.message)),
  ]);

  return {
    session: {
      access_token: r.data.access_token,
      refresh_token: r.data.refresh_token,
      expires_in: r.data.expires_in,
    },
  };
});

// POST /api/forgot  { employee_id }  -> always the same answer (no hint whether the ID exists)
"use strict";
const L = require("../../server/lib");

const SAME = { ok: true, message: "If that Employee ID has an account, we've emailed a reset link to its email address." };

exports.handler = L.handler(async ({ body, ip, ua, origin }) => {
  const employeeId = L.normEmployeeId(body.employee_id);
  if (!employeeId) throw new L.HttpError(400, "Enter your Employee ID.");

  const ipCount = await L.countEvents({ event: "password_reset_requested", field: "ip", value: ip, minutes: 15 });
  if (ipCount >= 5) throw new L.HttpError(429, "Too many requests. Please wait 15 minutes and try again.");
  const empCount = await L.countEvents({ event: "password_reset_requested", field: "employee_id", value: employeeId, minutes: 15 });

  const acct = await L.accountByEmployeeId(employeeId);
  await L.logEvent("password_reset_requested", { employee_id: employeeId, user_id: acct?.user_id || null, ip, ua, detail: acct ? null : "unknown id" });
  if (!acct || empCount >= 3) {
    await L.sleep(300);
    return SAME;
  }
  const r = await L.gotrue("recover", { query: `?redirect_to=${encodeURIComponent(origin + "/")}`, body: { email: acct.email } });
  if (!r.ok) console.error("recover failed", r.status, JSON.stringify(r.data || {}).slice(0, 300));
  return SAME;
});

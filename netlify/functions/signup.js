// POST /api/signup  { employee_id, email, phone, password, accept_terms }
// Only people an admin added on the Team page (with this Employee ID + work email) can sign up.
"use strict";
const L = require("../../server/lib");

const NO_MATCH = "This Employee ID and email don't match our team list. Ask an admin to add them on the Team page.";

exports.handler = L.handler(async ({ body, ip, ua, origin }) => {
  const employeeId = L.normEmployeeId(body.employee_id);
  const email = L.normEmail(body.email);
  const phone = L.normPhone(body.phone);
  const password = body.password;
  if (!employeeId) throw new L.HttpError(400, "Enter a valid Employee ID (letters and numbers).");
  if (!email) throw new L.HttpError(400, "Enter a valid email address.");
  if (!phone) throw new L.HttpError(400, "Enter a valid mobile number (10–15 digits, e.g. +919876543210).");
  if (!L.validPassword(password)) throw new L.HttpError(400, "Password must be 8–72 characters with at least one letter and one number.");
  if (body.accept_terms !== true) throw new L.HttpError(400, "Please accept the Privacy Policy.");

  if ((await L.countEvents({ event: "signup_failed", field: "ip", value: ip, minutes: 60 })) +
      (await L.countEvents({ event: "signup", field: "ip", value: ip, minutes: 60 })) >= 10) {
    throw new L.HttpError(429, "Too many sign-up attempts from this network. Please try again later.");
  }

  const failed = async (status, msg, detail) => {
    await L.logEvent("signup_failed", { employee_id: employeeId, ip, ua, detail });
    throw new L.HttpError(status, msg);
  };

  // Must match an active team member's Employee ID AND work email.
  const member = (await L.members()).find(
    (m) => L.normEmployeeId(m.employeeId) === employeeId && String(m.email || "").trim().toLowerCase() === email
  );
  if (!member || !L.memberActive(member)) return failed(400, NO_MATCH, member ? "member inactive" : "no member match");

  // Already has an account?
  const existingByEmp = await L.accountByEmployeeId(employeeId);
  const existingByMember = (await L.rest(`hub_accounts?select=user_id&member_id=eq.${L.enc(member.id)}&limit=1`))?.[0];
  if (existingByEmp || existingByMember) {
    return failed(409, "An account already exists for this Employee ID. Log in, or use “Forgot password”.", "already registered");
  }

  const redirect = `?redirect_to=${encodeURIComponent(origin + "/")}`;
  const link = (userId) =>
    L.rest("hub_accounts", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: { user_id: userId, employee_id: employeeId, member_id: member.id, email, phone },
    });

  // Same email already has a Supabase login (e.g. Google sign-in on the main web app):
  // link it and email a "set your password" link instead of creating a second login.
  const existingUserId = await L.rpc("hub_user_id_by_email", { p_email: email });
  if (existingUserId) {
    await link(existingUserId);
    await L.gotrue("recover", { query: redirect, body: { email } });
    await L.logEvent("signup", { employee_id: employeeId, user_id: existingUserId, ip, ua, detail: "linked existing login" });
    return { needs_password_link: true, email_hint: L.maskEmail(email) };
  }

  const r = await L.gotrue("signup", {
    query: redirect,
    body: { email, password, data: { app: "styl-ops-hub", hub_employee_id: employeeId } },
  });
  if (!r.ok) {
    const msg = JSON.stringify(r.data || {});
    if (/weak|pwned|leaked/i.test(msg)) return failed(400, "That password is too easy to guess or has appeared in a data leak. Choose another.", "weak password");
    if (/rate|too many/i.test(msg)) return failed(429, "Too many emails sent. Please try again in an hour.", "email rate limit");
    console.error("signup failed", r.status, msg.slice(0, 300));
    return failed(500, "", "gotrue error " + r.status);
  }
  const user = r.data?.user || r.data;
  if (!user?.id) return failed(500, "", "no user id");
  try {
    await link(user.id);
  } catch (e) {
    console.error(e.message);
    return failed(409, "An account already exists for this Employee ID. Log in, or use “Forgot password”.", "link conflict");
  }
  await L.logEvent("signup", { employee_id: employeeId, user_id: user.id, ip, ua });

  if (r.data?.access_token) {
    return { session: { access_token: r.data.access_token, refresh_token: r.data.refresh_token, expires_in: r.data.expires_in } };
  }
  return { needs_confirmation: true, email_hint: L.maskEmail(email) };
});

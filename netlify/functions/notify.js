// POST /api/notify  (signed-in team members only; "Authorization: Bearer <access token>")
//   { type: "subscribe", subscription }        save this device for phone notifications
//   { type: "test" }                           test notification to my devices
//   { type: "password_changed" }               audit + alert my devices
//   { type: "logout" }                         audit
//   { type: "relay", to: [memberId], kind, title, body, url }
//        tell teammates about a task assigned to them / an @mention / an announcement
"use strict";
const L = require("../../server/lib");

const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);

exports.handler = L.handler(async ({ headers, body, ip, ua }) => {
  const { user } = await L.requireUser(headers);
  const acct = await L.accountByUserId(user.id);
  if (!acct) throw new L.HttpError(403, "Your login isn't linked to the team yet.");
  const type = String(body.type || "");

  if (type === "subscribe") {
    const s = body.subscription || {};
    const endpoint = String(s.endpoint || "");
    const p256dh = String(s.keys?.p256dh || "");
    const auth = String(s.keys?.auth || "");
    if (!/^https:\/\/[^\s]{10,1000}$/.test(endpoint) || !/^[A-Za-z0-9_-]{20,200}$/.test(p256dh) || !/^[A-Za-z0-9_-]{8,100}$/.test(auth)) {
      throw new L.HttpError(400, "Invalid notification subscription.");
    }
    // one row per device; re-assigned if someone else signs in on the same phone
    await L.rest("hub_push_subscriptions?on_conflict=endpoint", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: { user_id: user.id, endpoint, p256dh, auth, user_agent: ua },
    });
    await L.logEvent("push_enabled", { employee_id: acct.employee_id, user_id: user.id, ip, ua });
    return { ok: true };
  }

  if (type === "test") {
    const sent = await L.pushToUser(user.id, {
      title: "Notifications are on ✅",
      body: "You'll get alerts for new tasks, @mentions, announcements and sign-ins on this device.",
      url: "/#/overview",
      tag: "test",
    });
    if (!sent) throw new L.HttpError(400, "No device to notify yet — turn on notifications first.");
    return { ok: true, sent };
  }

  if (type === "password_changed") {
    await L.logEvent("password_changed", { employee_id: acct.employee_id, user_id: user.id, ip, ua });
    await L.pushToUser(user.id, {
      title: "Your password was changed",
      body: `Changed from ${L.device(ua)}. If this wasn't you, reset your password and contact your admin.`,
      url: "/#/settings",
      tag: "password",
    }).catch((e) => console.error(e.message));
    return { ok: true };
  }

  if (type === "logout") {
    await L.logEvent("logout", { employee_id: acct.employee_id, user_id: user.id, ip, ua });
    return { ok: true };
  }

  if (type === "relay") {
    const me = await L.memberById(acct.member_id);
    if (!L.memberActive(me)) throw new L.HttpError(403, "Not allowed.");
    const kind = String(body.kind || "");
    if (!["task", "mention", "announcement", "leave", "approval", "meeting"].includes(kind)) throw new L.HttpError(400, "Unknown notification.");
    let to = Array.isArray(body.to) ? body.to.map(String).filter((id) => L.RX.memberId.test(id) && id !== acct.member_id) : [];
    if (kind === "announcement") {
      if (me.role !== "admin" && me.role !== "manager") throw new L.HttpError(403, "Not allowed.");
      to = ["*"];
    }
    if (!to.length || to.length > 50) return { ok: true, sent: 0 };
    const accts = to[0] === "*"
      ? (await L.rest(`hub_accounts?select=user_id,member_id&limit=500`)).filter((a) => a.member_id !== acct.member_id)
      : (await L.rest(`hub_accounts?select=user_id,member_id&member_id=in.(${to.map((id) => L.enc(id)).join(",")})`)) || [];
    const url = /^\/#\/[a-z]{2,20}$/.test(String(body.url || "")) ? body.url : "/#/overview";
    const payload = { title: clean(body.title, 80) || "STYL OPS HUB", body: `${clean(me.name, 40)}: ${clean(body.body, 160)}`, url, tag: `${kind}-${Date.now() % 100000}` };
    let sent = 0;
    for (const a of accts) sent += await L.pushToUser(a.user_id, payload).catch(() => 0);
    return { ok: true, sent };
  }

  throw new L.HttpError(400, "Unknown request.");
});

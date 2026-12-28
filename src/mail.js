const nodemailer = require("nodemailer");
const config = require("./config");
const { escapeHtml } = require("./util");

const env = process.env;
const smtp = env.SMTP_HOST ? nodemailer.createTransport({
  host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 587), secure: env.SMTP_SECURE === "true",
  auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined
}) : null;
const from = env.MAIL_FROM || env.SMTP_USER;
// deploy/gmail-relay.gs: the same Gmail over HTTPS, for hosts that block SMTP. It wins when both are set.
const relay = env.MAIL_RELAY_URL || "";
const configured = Boolean(relay || smtp);

async function callRelay(body) {
  const response = await fetch(relay, { method: "POST", body: JSON.stringify({ secret: env.MAIL_RELAY_SECRET, ...body }), signal: AbortSignal.timeout(30000) });
  // Google answers with a web page instead of JSON when the script isn't deployed for "Anyone".
  const result = await response.json().catch(() => ({ error: `the relay answered ${response.status} without JSON; check its deployment` }));
  if (!result.ok) throw new Error(`Gmail relay: ${result.error}`);
  return result;
}
/** message: { to, subject, text, html } */
const send = message => relay ? callRelay(message) : smtp.sendMail({ from, ...message });
const check = async () => { if (relay) await callRelay({ check: true }); else await smtp.verify(); };

const layout = body => `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;background:#080d1b;color:#f5f8ff;padding:28px;border-radius:14px;line-height:1.8"><h2 style="margin:0 0 16px;color:#39c7ff">قعدة دراعات</h2>${body}</div>`;

/** Sends in the background: a mail problem never fails the user's own action. */
function notify(to, subject, text) {
  if (!configured || !to) return;
  send({ to, subject, text: `${text}\n${config.appBaseUrl}`, html: layout(`<p>${escapeHtml(text)}</p><p><a style="color:#39c7ff" href="${escapeHtml(config.appBaseUrl)}">افتح قعدة دراعات</a></p>`) })
    .catch(error => console.error("Email notification:", error.message));
}

async function deliverCode(email, code) {
  if (configured) {
    await send({
      to: email, subject: "رمز التحقق - قعدة دراعات",
      text: `رمز التحقق الخاص بك هو ${code}. الرمز صالح لمدة 5 دقائق ولا تشاركه مع أي شخص.`,
      html: layout(`<p>رمز التحقق الخاص بك:</p><div dir="ltr" style="font-size:32px;font-weight:bold;letter-spacing:8px">${code}</div><p>صالح لمدة 5 دقائق فقط. لا تشاركه مع أي شخص.</p>`)
    });
    return { message: "بعتنالك رمز التحقق على بريدك." };
  }
  if (config.production) throw new Error("Email is not configured");
  console.log(`[2a3det Dera3at OTP] ${email}: ${code}`);
  return config.showOtp ? { message: "وضع تجريبي", devCode: code } : { message: "وضع تجريبي: الرمز مكتوب في نافذة السيرفر." };
}

module.exports = { configured, check, send, layout, notify, deliverCode };

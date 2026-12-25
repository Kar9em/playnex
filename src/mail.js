const nodemailer = require("nodemailer");
const config = require("./config");
const { escapeHtml } = require("./util");

const env = process.env;
const transport = env.SMTP_HOST ? nodemailer.createTransport({
  host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 587), secure: env.SMTP_SECURE === "true",
  auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined
}) : null;
const from = env.MAIL_FROM || env.SMTP_USER;

const layout = body => `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;background:#080d1b;color:#f5f8ff;padding:28px;border-radius:14px;line-height:1.8"><h2 style="margin:0 0 16px;color:#39c7ff">PLAYNEX</h2>${body}</div>`;

/** Sends in the background: a mail problem never fails the user's own action. */
function notify(to, subject, text) {
  if (!transport || !to) return;
  transport.sendMail({ from, to, subject, text: `${text}\n${config.appBaseUrl}`, html: layout(`<p>${escapeHtml(text)}</p><p><a style="color:#39c7ff" href="${escapeHtml(config.appBaseUrl)}">افتح PLAYNEX</a></p>`) })
    .catch(error => console.error("Email notification:", error.message));
}

async function deliverCode(email, code) {
  if (transport) {
    await transport.sendMail({
      from, to: email, subject: "رمز التحقق - PLAYNEX",
      text: `رمز التحقق الخاص بك هو ${code}. الرمز صالح لمدة 5 دقائق ولا تشاركه مع أي شخص.`,
      html: layout(`<p>رمز التحقق الخاص بك:</p><div dir="ltr" style="font-size:32px;font-weight:bold;letter-spacing:8px">${code}</div><p>صالح لمدة 5 دقائق فقط. لا تشاركه مع أي شخص.</p>`)
    });
    return { message: "بعتنالك رمز التحقق على بريدك." };
  }
  if (config.production) throw new Error("SMTP is not configured");
  console.log(`[PLAYNEX OTP] ${email}: ${code}`);
  return config.showOtp ? { message: "وضع تجريبي", devCode: code } : { message: "وضع تجريبي: الرمز مكتوب في نافذة السيرفر." };
}

module.exports = { transport, from, layout, notify, deliverCode };

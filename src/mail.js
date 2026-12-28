const nodemailer = require("nodemailer");
const config = require("./config");
const { escapeHtml } = require("./util");

const env = process.env;
const smtp = env.SMTP_HOST ? nodemailer.createTransport({
  host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 587), secure: env.SMTP_SECURE === "true",
  auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined
}) : null;
const from = env.MAIL_FROM || (env.SMTP_USER && `Pausa <${env.SMTP_USER}>`);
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
const send = message => relay ? callRelay({ name: "Pausa", ...message }) : smtp.sendMail({ from, ...message });
const check = async () => { if (relay) await callRelay({ check: true }); else await smtp.verify(); };

/** The frame of every email. title and hint are plain text; body is ready HTML. Mail apps drop SVG and most CSS, hence the PNG and the tables. */
const layout = ({ title, body, hint = "" }) => `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#eef0f6">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(hint || title)}</div>
<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" style="background:#eef0f6"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:18px;overflow:hidden;font-family:Tahoma,Arial,sans-serif;color:#1c2233">
<tr><td align="center" bgcolor="#0d121d" style="background:#0d121d;padding:30px 24px"><img src="${escapeHtml(config.appBaseUrl)}/email-logo.png" width="190" height="44" alt="Pausa" style="display:block;border:0;color:#ffffff;font-size:26px;font-weight:bold;text-align:center"></td></tr>
<tr><td height="4" bgcolor="#ff3d81" style="height:4px;line-height:4px;font-size:0;background:linear-gradient(90deg,#ffb02e,#ff3d81,#7a4dff)">&nbsp;</td></tr>
<tr><td align="right" style="padding:30px 28px 26px;font-size:16px;line-height:1.9;text-align:right"><h1 style="margin:0 0 12px;font-size:21px;line-height:1.6;color:#0d121d">${escapeHtml(title)}</h1>${body}</td></tr>
<tr><td align="center" style="padding:16px 24px 22px;border-top:1px solid #e6e8f0;font-size:12px;line-height:1.8;color:#6b7285">وصلتك الرسالة دي عشان عندك حساب أو طلب على Pausa.<br><a href="${escapeHtml(config.appBaseUrl)}" style="color:#6b3ff0;text-decoration:none">افتح الموقع</a></td></tr>
</table></td></tr></table></body></html>`;
const button = (label, url, color = "#6b3ff0") => `<a href="${escapeHtml(url)}" style="display:inline-block;margin:8px 0 8px 8px;padding:12px 28px;border-radius:10px;background:${color};color:#ffffff;font-weight:bold;text-decoration:none">${escapeHtml(label)}</a>`;

/** Sends in the background: a mail problem never fails the user's own action. */
function notify(to, subject, text) {
  if (!configured || !to) return;
  send({ to, subject, text: `${text}\n${config.appBaseUrl}`, html: layout({ title: subject, hint: text, body: `<p style="margin:0 0 14px">${escapeHtml(text)}</p>${button("افتح Pausa", config.appBaseUrl)}` }) })
    .catch(error => console.error("Email notification:", error.message));
}

async function deliverCode(email, code) {
  if (configured) {
    await send({
      to: email, subject: "رمز التحقق - Pausa",
      text: `رمز التحقق بتاعك على Pausa هو ${code}. صالح لمدة 5 دقائق. متشاركوش مع حد، ولو مطلبتوش تجاهل الرسالة.`,
      html: layout({
        title: "رمز التحقق بتاعك", hint: "الرمز صالح لمدة 5 دقائق.",
        body: `<p style="margin:0">اكتب الرمز ده في الموقع عشان تكمّل:</p><div dir="ltr" style="margin:18px 0;padding:18px 8px;border-radius:14px;background:#f4f1ff;border:1px solid #ddd3ff;text-align:center;font-family:Consolas,Menlo,monospace;font-size:36px;line-height:1.3;font-weight:bold;letter-spacing:10px;color:#0d121d">${code}</div><p style="margin:0;font-size:14px;color:#5b6478">صالح لمدة 5 دقائق. متشاركوش مع حد، ولو مطلبتوش تجاهل الرسالة.</p>`
      })
    });
    return { message: "بعتنالك رمز التحقق على بريدك." };
  }
  if (config.production) throw new Error("Email is not configured");
  console.log(`[Pausa OTP] ${email}: ${code}`);
  return config.showOtp ? { message: "وضع تجريبي", devCode: code } : { message: "وضع تجريبي: الرمز مكتوب في نافذة السيرفر." };
}

module.exports = { configured, check, send, layout, button, notify, deliverCode };

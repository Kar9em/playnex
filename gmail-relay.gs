// Sends PLAYNEX emails from your Gmail when the host blocks SMTP, as Railway's free plan does.
// Paste into a new project on https://script.google.com and put the same long random value here and in MAIL_RELAY_SECRET.
const SECRET = "put-the-secret-here";

function doPost(e) {
  const reply = body => ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
  try {
    const mail = JSON.parse(e.postData.contents);
    if (SECRET.length < 32 || mail.secret !== SECRET) return reply({ ok: false, error: "wrong secret" });
    if (mail.check) return reply({ ok: true, left: MailApp.getRemainingDailyQuota() });
    MailApp.sendEmail({ to: mail.to, subject: mail.subject, body: mail.text, htmlBody: mail.html, name: "PLAYNEX" });
    return reply({ ok: true });
  } catch (error) {
    return reply({ ok: false, error: String(error.message || error) });
  }
}

// Sends 2a3det Dera3at emails from your Gmail when the host blocks SMTP, as Railway's free plan does.
// Paste into a new project on https://script.google.com, run setup once, then deploy it as a web app.
const properties = PropertiesService.getScriptProperties();

/** Creates the shared secret, asks for permission to send mail, and prints the line for the host's variables. */
function setup() {
  let secret = properties.getProperty("SECRET");
  if (!secret) {
    secret = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
    properties.setProperty("SECRET", secret);
  }
  MailApp.getRemainingDailyQuota();
  console.log("MAIL_RELAY_SECRET=" + secret);
}

function doPost(e) {
  const reply = body => ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
  try {
    const mail = JSON.parse(e.postData.contents);
    const secret = properties.getProperty("SECRET");
    if (!secret) return reply({ ok: false, error: "run setup first" });
    if (mail.secret !== secret) return reply({ ok: false, error: "wrong secret" });
    if (mail.check) return reply({ ok: true, left: MailApp.getRemainingDailyQuota() });
    MailApp.sendEmail({ to: mail.to, subject: mail.subject, body: mail.text, htmlBody: mail.html, name: "قعدة دراعات" });
    return reply({ ok: true });
  } catch (error) {
    return reply({ ok: false, error: String(error.message || error) });
  }
}

require("dotenv").config({ path: require("path").join(__dirname, ".env") });
const config = require("./src/config");

if (config.sessionSecret.length < 32 || config.sessionSecret.startsWith("put-a-long-random")) {
  console.error("SESSION_SECRET must be a private random value of at least 32 characters. See README.md."); process.exit(1);
}

if (config.losesData) {
  console.error("No Railway volume is attached, so every restart would erase the data. Add a volume mounted at /data, then redeploy."); process.exit(1);
}

const app = require("./src/app");
const db = require("./src/db");
const backup = require("./src/backup");
const mail = require("./src/mail");
const { purgeExpired } = require("./src/session-store");

if (!db.prepare("SELECT 1 FROM admins").get()) console.warn("No admin account yet: set ADMIN_EMAIL and ADMIN_PASSWORD in .env, then restart. Until then nobody can approve places.");
if (mail.configured) mail.check().then(() => console.log("Email is ready")).catch(error => console.error("Email error:", error.message));
else console.warn("Email is not configured (SMTP_HOST or MAIL_RELAY_URL). Codes are printed here in development and unavailable in production.");

const daily = () => {
  purgeExpired();
  db.prepare("DELETE FROM verification_codes WHERE created_at<?").run(Date.now() - 86400000);
  backup().catch(error => console.error("Backup failed:", error.message));
};
// The reset is for the live site alone, never for a copy running elsewhere.
const ready = config.railway ? require("./src/reset")() : Promise.resolve();
ready.then(() => {
  daily();
  setInterval(daily, 6 * 3600000).unref();
  app.listen(config.PORT, () => console.log(`PLAYNEX: http://localhost:${config.PORT}`));
}).catch(error => { console.error("Reset failed:", error); process.exit(1); });

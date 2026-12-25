const path = require("path");

const ROOT = path.join(__dirname, "..");
const env = process.env;
// Railway sets these itself, so a deploy there needs no path, address or mode settings.
const railway = Boolean(env.RAILWAY_ENVIRONMENT_ID || env.RAILWAY_ENVIRONMENT);
const volume = env.RAILWAY_VOLUME_MOUNT_PATH || "";
const production = env.NODE_ENV === "production" || railway;
const DATA_DIR = env.DATA_DIR ? path.resolve(env.DATA_DIR) : volume || path.join(ROOT, "data");

module.exports = {
  ROOT,
  DATA_DIR,
  // Public files: logos and gallery photos.
  UPLOAD_DIR: env.UPLOAD_DIR ? path.resolve(env.UPLOAD_DIR) : volume ? path.join(volume, "uploads") : path.join(ROOT, "public", "uploads"),
  // Verification evidence is private, so it lives outside public/.
  EVIDENCE_DIR: path.join(DATA_DIR, "evidence"),
  BACKUP_DIR: path.join(DATA_DIR, "backups"),
  PORT: Number(env.PORT) || 3000,
  production,
  railway,
  losesData: railway && !volume && !env.DATA_DIR,
  sessionSecret: env.SESSION_SECRET || "",
  // Showing codes on screen lets anyone sign in as anyone, so production ignores the flag.
  showOtp: !production && env.DEV_SHOW_OTP === "true",
  trustProxy: env.TRUST_PROXY === undefined ? (production ? 1 : 0) : Number(env.TRUST_PROXY) || 0,
  appBaseUrl: (env.APP_BASE_URL || (env.RAILWAY_PUBLIC_DOMAIN && `https://${env.RAILWAY_PUBLIC_DOMAIN}`) || `http://localhost:${Number(env.PORT) || 3000}`).replace(/\/$/, ""),
  adminEmail: (env.ADMIN_EMAIL || "").trim().toLowerCase(),
  adminUsername: env.ADMIN_USERNAME || "admin",
  adminPassword: env.ADMIN_PASSWORD || "",
  geminiKey: env.GEMINI_API_KEY || "",
  geminiModel: env.GEMINI_MODEL || "gemini-3.8-flash"
};

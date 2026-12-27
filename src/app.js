const fs = require("fs");
const path = require("path");
const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const config = require("./config");
const google = require("./google");
const { SqliteStore, MAX_AGE } = require("./session-store");
const { limit, signOut, HttpError } = require("./util");

const app = express();
app.set("trust proxy", config.trustProxy);
// Only opened up for Google's sign-in button, as its setup guide asks.
const gsi = google.CLIENT_ID ? ["https://accounts.google.com/gsi/"] : [];
app.use(helmet({
  crossOriginOpenerPolicy: { policy: gsi.length ? "same-origin-allow-popups" : "same-origin" },
  // Both would force https, which breaks opening a local server from a phone on the same network.
  strictTransportSecurity: config.production,
  contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"], scriptSrc: ["'self'", ...gsi], styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", ...gsi],
    fontSrc: ["'self'", "https://fonts.gstatic.com"], imgSrc: ["'self'", "data:", "blob:"], connectSrc: ["'self'", ...gsi], frameSrc: gsi.length ? gsi : ["'none'"],
    upgradeInsecureRequests: config.production ? [] : null
  } }
}));
app.use("/uploads", express.static(config.UPLOAD_DIR, { maxAge: "30d", immutable: true, fallthrough: false }));
app.use(express.static(path.join(config.ROOT, "public")));

app.use("/api", limit("api", 600, 60000), express.json({ limit: "200kb" }), session({
  name: "playnex.sid", store: new SqliteStore(), secret: config.sessionSecret, resave: false, saveUninitialized: false, rolling: true,
  cookie: { httpOnly: true, sameSite: "lax", secure: config.production, maxAge: MAX_AGE }
}));
// data_since shows from outside whether the data outlives a restart.
const started = new Date().toISOString();
app.get("/api/health", (_req, res) => res.json({ version: require("../package.json").version, started_at: started, data_since: fs.statSync(path.join(config.DATA_DIR, "playstation.db")).birthtime }));
app.get("/api/session", (req, res) => res.json({ role: req.session.placeId ? "owner" : req.session.customerId ? "customer" : null, admin: req.session.adminUntil > Date.now() }));
app.post("/api/logout", (req, res) => signOut(req, res, ["placeId", "customerId"], () => res.json({ success: true })));
app.use("/api/customer", require("./routes/customer"));
app.use("/api/chat", require("./routes/chat"));
app.use("/api/business", require("./routes/business").router);
app.use("/api/admin", require("./routes/admin"));
app.use("/api", require("./routes/public"), require("./routes/extras"), require("./routes/stock"), require("./routes/accounts"), require("./routes/owner"));
app.use("/api", (_req, res) => res.status(404).json({ error: "غير موجود" }));

const page = file => (_req, res) => res.set("Referrer-Policy", gsi.length ? "no-referrer-when-downgrade" : "no-referrer").sendFile(path.join(config.ROOT, "public", file));
app.get("/admin", page("admin.html"));
app.get(["/", "/tournaments", "/place/:id", "/account", "/dashboard"], page("index.html"));
app.use((_req, res) => res.redirect("/"));

const UPLOAD_ERRORS = { LIMIT_FILE_SIZE: "حجم الصورة أكبر من المسموح.", LIMIT_FILE_COUNT: "عدد الصور أكبر من المسموح.", LIMIT_UNEXPECTED_FILE: "عدد الصور أكبر من المسموح." };
app.use((error, _req, res, _next) => {
  if (UPLOAD_ERRORS[error.code]) return res.status(400).json({ error: UPLOAD_ERRORS[error.code] });
  const status = error.status || 500;
  if (status >= 500 && status !== 502 && status !== 503) console.error(error);
  // Only messages written for people reach them.
  res.status(status).json({ error: error instanceof HttpError ? error.message : "تعذر تنفيذ الطلب" });
});

module.exports = app;

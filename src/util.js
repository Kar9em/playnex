const crypto = require("crypto");
const { railway } = require("./config");

const clean = value => String(value ?? "").trim();
const validEmail = value => /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(value);
const normalizePhone = value => clean(value).replace(/[\s()-]/g, "");
const validPhone = value => /^\+?[0-9]{8,15}$/.test(normalizePhone(value));
const validLink = value => { try { return new URL(value).protocol === "https:"; } catch { return false; } };
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const newCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, "0");
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };
const wrap = handler => (req, res, next) => Promise.resolve().then(() => handler(req, res, next)).catch(next);

const readNumber = (value, message, { min = 0, max = 1000000 } = {}) => {
  const n = Number(value);
  return clean(value) !== "" && n >= min && n <= max ? n : fail(400, message);
};
const readPrice = value => readNumber(value, "اكتب سعر صحيح.", { max: 100000 });

// In-memory counters: enough for one server process, and they reset on restart.
const counters = new Map();
function hit(key, max, windowMs) {
  const now = Date.now();
  let item = counters.get(key);
  if (!item || item.until < now) counters.set(key, item = { count: 0, until: now + windowMs });
  return ++item.count <= max;
}
// Railway reports the visitor in X-Real-IP; counting proxies there could lump all visitors together.
const visitor = req => (railway && req.get("x-real-ip")) || req.ip;
const limit = (name, max, windowMs) => (req, res, next) =>
  hit(`${name}|${visitor(req)}`, max, windowMs) ? next() : res.status(429).json({ error: "محاولات كثيرة. حاول مرة تانية بعد شوية." });
setInterval(() => { const now = Date.now(); for (const [k, v] of counters) if (v.until < now) counters.delete(k); }, 60000).unref();

const loginKey = (req, identity) => `login|${visitor(req)}|${identity}`;
function checkLogin(key) {
  const item = counters.get(key);
  if (item && item.until > Date.now() && item.count >= 5) fail(429, "محاولات كثيرة. حاول بعد 30 ثانية.");
}
function loginFailed(key) {
  hit(key, 5, 10 * 60000);
  const item = counters.get(key);
  if (item.count >= 5) item.until = Date.now() + 30000;
}
const loginSucceeded = key => counters.delete(key);

/** A new session id on sign-in, so an id planted earlier is useless. The admin page keeps its own sign-in beside
 *  the site's, or signing in to one would sign the other out in every open tab. */
const signIn = (req, identity) => new Promise((resolve, reject) => {
  const { adminId, adminUntil, placeId, staffId, customerId } = req.session;
  const kept = identity.adminId ? { placeId, staffId, customerId } : { adminId, adminUntil };
  req.session.regenerate(error => { if (error) return reject(error); Object.assign(req.session, kept, identity); resolve(); });
});
/** Signs out one side and leaves the other. */
function signOut(req, res, keys, done) {
  for (const key of keys) delete req.session[key];
  if (req.session.placeId || req.session.customerId || req.session.adminId) return done();
  req.session.destroy(() => { res.clearCookie("playnex.sid"); done(); });
}

const guard = (key, message) => (req, res, next) => req.session[key] ? next() : res.status(401).json({ error: message });
/** Anyone working for the place: its owner, or staff the owner added. Staff sessions carry both ids. */
const team = guard("placeId", "سجّل الدخول أولاً");
/** The owner alone. Every new route for places starts here, and is opened to staff only on purpose. */
const owner = (req, res, next) => team(req, res, () => req.session.staffId ? res.status(403).json({ error: "الجزء ده لصاحب المكان بس." }) : next());
const customer = guard("customerId", "سجّل دخول العميل أولاً");
const ADMIN_AGE = 7 * 24 * 3600000; // shorter than for everyone else, counted from the last use
const admin = (req, res, next) => {
  if (!req.session.adminId || !(req.session.adminUntil > Date.now())) return res.status(401).json({ error: "يلزم دخول الإدارة" });
  if (req.session.adminUntil < Date.now() + ADMIN_AGE - 3600000) req.session.adminUntil = Date.now() + ADMIN_AGE;
  next();
};
const adminIdentity = adminId => ({ adminId, adminUntil: Date.now() + ADMIN_AGE });

module.exports = { clean, validEmail, normalizePhone, validPhone, validLink, hash, newCode, escapeHtml, HttpError, fail, wrap, readNumber, readPrice, limit, loginKey, checkLogin, loginFailed, loginSucceeded, signIn, signOut, adminIdentity, owner, team, customer, admin };

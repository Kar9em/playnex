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

/** A new session id on sign-in, so an id planted earlier is useless. */
const signIn = (req, identity) => new Promise((resolve, reject) =>
  req.session.regenerate(error => { if (error) return reject(error); Object.assign(req.session, identity); resolve(); }));

const guard = (key, message) => (req, res, next) => req.session[key] ? next() : res.status(401).json({ error: message });
const owner = guard("placeId", "سجّل الدخول أولاً");
const customer = guard("customerId", "سجّل دخول العميل أولاً");
const admin = guard("adminId", "يلزم دخول الإدارة");

module.exports = { clean, validEmail, normalizePhone, validPhone, validLink, hash, newCode, escapeHtml, HttpError, fail, wrap, limit, loginKey, checkLogin, loginFailed, loginSucceeded, signIn, owner, customer, admin };

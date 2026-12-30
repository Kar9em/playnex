// Tells open pages that something changed, so they reload their data by themselves. The signal carries no data:
// each page asks for what it may see through the usual routes.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const db = require("./db");
const { ROOT } = require("./config");
const { placeOf } = require("./screen");
const { version } = require("../package.json");

const MAX_STREAMS = 2000, HEARTBEAT = 25000;
const streams = new Set();

/** Changes with every edit to the page files, so pages left open can move to a new version. */
const publicDir = path.join(ROOT, "public");
const BUILD = fs.readdirSync(publicDir).filter(name => /\.(js|css|html)$/.test(name)).sort()
  .reduce((sum, name) => sum.update(name).update(fs.readFileSync(path.join(publicDir, name))), crypto.createHash("sha256")).digest("hex").slice(0, 12);

/** ?watch= is a place id, "public" for the lists of places and tournaments, or "mine" for the visitor's own pages, or "tv-" and a screen's secret, or "admin". */
function stream(req, res) {
  if (streams.size >= MAX_STREAMS) return res.status(503).json({ error: "تعذر تنفيذ الطلب" });
  const { watch } = req.query, mine = watch === "mine", tv = /^tv-(\w+)$/.exec(watch), { placeId, customerId, adminId, adminUntil } = req.session;
  const entry = { res, watch: watch === "public" ? "public" : Number(watch) || null, placeId: mine ? placeId : tv ? placeOf(tv[1])?.id : null, customerId: mine && customerId, admin: watch === "admin" && adminId && adminUntil > Date.now() };
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
  res.write(`retry: 3000\nid: ${version}\nevent: build\ndata: ${BUILD}\n\n`);
  streams.add(entry);
  res.on("close", () => streams.delete(entry));
}
setInterval(() => { for (const s of streams) s.res.write(":\n\n"); }, HEARTBEAT).unref();

const deals = db.prepare(`SELECT EXISTS(SELECT 1 FROM bookings WHERE customer_id=@customer AND place_id=@place) OR EXISTS(SELECT 1 FROM conversations WHERE customer_id=@customer AND place_id=@place) AS yes`);

/** Without a place, everyone is told. hidden: nothing on the public pages changed. */
function changed(place, hidden = false) {
  for (const s of streams) {
    const concerned = s.admin || (s.watch && !hidden && (!place || s.watch === "public" || s.watch === place)) ||
      (s.placeId && (!place || s.placeId === place)) || (s.customerId && (!place || deals.get({ customer: s.customerId, place }).yes));
    if (concerned) s.res.write("data: changed\n\n");
  }
}

// Signing in and codes change nothing that a page shows.
const SILENT = /\/(login|logout|google|forgot|reset|quote|analyze|request-code|verify-code|request-email-code|verify-email-code)$|^\/customer\/(push|favorites|waitlist)(\/|$)/;
const HIDDEN = /^\/(chat|requests|complaints|customer\/conversations|sessions|table|owner\/(entries|purchases|sales|counts|debts|staff|shift|loyalty\/adjust|qr|package-sales|upkeep|complaints))(\/|$)/;
// These free a room, which the public pages of a place that shows its free rooms must hear about.
const FREES = /^\/sessions\/\d+\/(end|move)$/, showsFree = db.prepare("SELECT 1 FROM places WHERE id=? AND show_free=1");
/** Announces every successful write. A route whose place is in neither the session nor the body sets res.locals.placeId. */
function announce(req, res, next) {
  const { path: url } = req;
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || SILENT.test(url)) return next();
  res.on("finish", () => {
    if (res.statusCode >= 400) return;
    const place = url.startsWith("/admin/") ? null : res.locals.placeId || req.session?.placeId || Number(req.body?.placeId) || null;
    try { changed(place, HIDDEN.test(url) && !(FREES.test(url) && showsFree.get(place))); } catch (error) { console.error("Live update:", error.message); }
  });
  next();
}

module.exports = { stream, announce };

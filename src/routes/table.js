// Ordering from the table: each room has a QR code whose link carries a secret. An order waits until someone at the place accepts it,
// so a link opened from home can bother nobody more than a refused request would.
const router = require("express").Router();
const crypto = require("crypto");
const qrcode = require("qrcode-generator");
const db = require("../db");
const { appBaseUrl } = require("../config");
const { sell } = require("../stock");
const { nameOf } = require("../shifts");
const { clean, fail, wrap, limit, owner, team } = require("../util");

const MAX_WAITING = 5, MAX_LINES = 20, FRESH = 6 * 3600000;
const newToken = () => crypto.randomBytes(9).toString("base64url");
const tableOf = token => db.prepare("SELECT r.id,r.name,r.place_id,p.name AS place_name,p.logo FROM rooms r JOIN places p ON p.id=r.place_id AND p.suspended=0 WHERE r.qr_token=?").get(clean(token) || "-") || fail(404, "الكود ده اتغيّر. اطلب من المكان الكود الجديد.");
const present = ({ items, ...order }) => ({ ...order, items: JSON.parse(items) });
const waitingAt = placeId => db.prepare("SELECT id,room_id,room_name,items,total,note,created_at FROM table_orders WHERE place_id=? AND status='pending' AND created_at>? ORDER BY id").all(placeId, Date.now() - FRESH).map(present);

router.get("/table/:token", wrap((req, res) => {
  const table = tableOf(req.params.token), keys = clean(req.query.keys).split(",").slice(0, 20);
  res.json({
    place: { id: table.place_id, name: table.place_name, logo: table.logo }, room: table.name,
    menu: db.prepare("SELECT id,name,price,(stock IS NOT NULL AND stock<=0) AS out FROM menu_items WHERE place_id=? AND for_sale=1 ORDER BY name").all(table.place_id),
    // Only the orders this phone made: it holds their keys.
    orders: db.prepare("SELECT key,items,total,status,created_at FROM table_orders WHERE room_id=? AND created_at>? ORDER BY id DESC LIMIT 50").all(table.id, Date.now() - FRESH).filter(o => keys.includes(o.key)).map(present)
  });
}));
// Everyone at a place may share one address, so the limit is loose and the real one is per table.
router.post("/table/:token/orders", limit("table", 100, 10 * 60000), wrap((req, res) => {
  const table = tableOf(req.params.token), lines = Array.isArray(req.body.items) ? req.body.items : [];
  if (!lines.length || lines.length > MAX_LINES) fail(400, "اختار طلب واحد على الأقل.");
  const items = lines.map(line => {
    const item = db.prepare("SELECT id,name,price,stock FROM menu_items WHERE id=? AND place_id=? AND for_sale=1").get(Number(line?.id) || 0, table.place_id) || fail(409, "فيه صنف اتشال من المنيو. اختار تاني."), qty = Number(line.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 20) fail(400, "العدد من 1 لـ 20.");
    if (item.stock !== null && item.stock <= 0) fail(409, `${item.name} خلص. اختار حاجة تانية.`);
    return { id: item.id, name: item.name, price: item.price, qty };
  });
  const key = crypto.randomBytes(8).toString("hex");
  db.transaction(() => {
    if (db.prepare("SELECT COUNT(*) AS n FROM table_orders WHERE room_id=? AND status='pending' AND created_at>?").get(table.id, Date.now() - FRESH).n >= MAX_WAITING) fail(429, "فيه طلبات لسه مستنية رد. استنى شوية أو نادي حد من المكان.");
    db.prepare("INSERT INTO table_orders(key,place_id,room_id,room_name,items,total,note,created_at) VALUES(?,?,?,?,?,?,?,?)").run(key, table.place_id, table.id, table.name, JSON.stringify(items), items.reduce((n, i) => n + i.price * i.qty, 0), clean(req.body.note).slice(0, 200), Date.now());
  }).immediate();
  res.locals.placeId = table.place_id;
  res.status(201).json({ key });
}));

router.post("/owner/orders/:id/:action", team, wrap((req, res) => {
  const { placeId } = req.session, { action } = req.params;
  if (!["accept", "reject"].includes(action)) fail(400, "إجراء غير صالح.");
  const onSession = db.transaction(() => {
    const order = db.prepare("SELECT * FROM table_orders WHERE id=? AND place_id=?").get(req.params.id, placeId) || fail(404, "الطلب غير موجود.");
    if (order.status !== "pending") fail(409, "الطلب ده اترد عليه خلاص.");
    db.prepare("UPDATE table_orders SET status=? WHERE id=?").run(action === "accept" ? "accepted" : "rejected", order.id);
    if (action === "reject") return null;
    const session = db.prepare("SELECT id FROM play_sessions WHERE room_id=? AND ended_at IS NULL").get(order.room_id);
    for (const item of JSON.parse(order.items)) {
      const line = sell(placeId, { item_id: item.id, price: item.price, qty: item.qty }); // at the price the customer saw
      if (session) db.prepare("INSERT INTO session_items(session_id,item_id,name,price,qty,unit_cost,stocked) VALUES(@session,@item_id,@name,@price,@qty,@unit_cost,@stocked)").run({ session: session.id, ...line });
      else db.prepare("INSERT INTO counter_sales(place_id,item_id,name,price,qty,unit_cost,stocked,sold_at,by_name) VALUES(@place,@item_id,@name,@price,@qty,@unit_cost,@stocked,@now,@by)").run({ place: placeId, now: Date.now(), by: nameOf(req), ...line });
    }
    return Boolean(session);
  }).immediate();
  res.json({ on_session: onSession });
}));

function svgOf(url) {
  const code = qrcode(0, "M");
  code.addData(url); code.make();
  return code.createSvgTag({ scalable: true, margin: 0 });
}
router.get("/owner/qr", owner, (req, res) => {
  const { placeId } = req.session;
  for (const { id } of db.prepare("SELECT id FROM rooms WHERE place_id=? AND qr_token IS NULL").all(placeId)) db.prepare("UPDATE rooms SET qr_token=? WHERE id=?").run(newToken(), id);
  res.json(db.prepare("SELECT id,name,qr_token FROM rooms WHERE place_id=? ORDER BY id").all(placeId).map(({ qr_token, ...room }) => { const url = `${appBaseUrl}/t/${qr_token}`; return { ...room, url, svg: svgOf(url) }; }));
});
router.post("/owner/qr/renew", owner, (req, res) => {
  for (const { id } of db.prepare("SELECT id FROM rooms WHERE place_id=?").all(req.session.placeId)) db.prepare("UPDATE rooms SET qr_token=? WHERE id=?").run(newToken(), id);
  res.json({ success: true });
});

module.exports = Object.assign(router, { waitingAt, svgOf });

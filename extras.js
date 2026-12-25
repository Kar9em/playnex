// The cafe menu, tournaments and the Excel export.
const router = require("express").Router();
const db = require("../db");
const { listedPlace } = require("../places");
const { cairoToEpoch, cairoDate, isDate, DAY } = require("../time");
const { notify } = require("../mail");
const { tellCustomer } = require("../notify");
const { clean, normalizePhone, validPhone, fail, wrap, limit, owner, customer } = require("../util");

const readPrice = value => { const n = Number(value); return clean(value) !== "" && n >= 0 && n <= 100000 ? n : fail(400, "اكتب سعر صحيح."); };

const menuOf = placeId => db.prepare("SELECT id,name,price FROM menu_items WHERE place_id=? ORDER BY name").all(placeId);
router.get("/places/:id/menu", wrap((req, res) => res.json(menuOf((listedPlace(req.params.id) || fail(404, "المكان غير موجود.")).id))));
router.get("/owner/menu", owner, (req, res) => res.json(menuOf(req.session.placeId)));
router.post("/owner/menu", owner, wrap((req, res) => {
  const name = clean(req.body.name).slice(0, 60) || fail(400, "اكتب اسم الصنف."), price = readPrice(req.body.price);
  if (menuOf(req.session.placeId).length >= 100) fail(400, "أقصى عدد 100 صنف.");
  db.prepare("INSERT INTO menu_items(place_id,name,price) VALUES(?,?,?)").run(req.session.placeId, name, price);
  res.status(201).json({ success: true });
}));
router.delete("/owner/menu/:id", owner, (req, res) => {
  db.prepare("DELETE FROM menu_items WHERE id=? AND place_id=?").run(req.params.id, req.session.placeId);
  res.json({ success: true });
});

const TOURNAMENT = "t.id,t.place_id,t.title,t.game,t.starts_at,t.fee,t.prize,t.max_players,(SELECT COUNT(*) FROM tournament_players WHERE tournament_id=t.id) AS players";
router.get("/tournaments", (req, res) => res.json(db.prepare(`SELECT ${TOURNAMENT},p.name AS place_name,p.area,p.governorate,
  EXISTS(SELECT 1 FROM tournament_players WHERE tournament_id=t.id AND customer_id=@me) AS joined
  FROM tournaments t JOIN places p ON p.id=t.place_id AND p.suspended=0 JOIN business_applications b ON b.place_id=p.id AND b.status='approved'
  WHERE t.starts_at>@now ORDER BY t.starts_at LIMIT 100`).all({ me: req.session.customerId || 0, now: Date.now() })));

const join = db.transaction((id, customerId, name, phone) => {
  const t = db.prepare(`SELECT ${TOURNAMENT} FROM tournaments t WHERE t.id=? AND t.starts_at>?`).get(id, Date.now());
  if (!t || !listedPlace(t.place_id)) fail(404, "البطولة غير متاحة.");
  if (db.prepare("SELECT 1 FROM tournament_players WHERE tournament_id=? AND customer_id=?").get(t.id, customerId)) fail(409, "أنت مشترك بالفعل.");
  if (t.players >= t.max_players) fail(409, "البطولة كملت.");
  db.prepare("INSERT INTO tournament_players(tournament_id,customer_id,name,phone) VALUES(?,?,?,?)").run(t.id, customerId, name, phone);
  return t;
});
router.post("/tournaments/:id/join", customer, limit("booking", 30, 3600000), wrap((req, res) => {
  const name = clean(req.body.name).slice(0, 60), phone = normalizePhone(req.body.phone);
  if (name.length < 2 || !validPhone(phone)) fail(400, "اكتب اسمك ورقم تليفون صحيح.");
  const t = join.immediate(Number(req.params.id), req.session.customerId, name, phone);
  db.prepare("UPDATE customers SET name=?,phone=? WHERE id=?").run(name, phone, req.session.customerId);
  if (t.players + 1 === t.max_players) notify(listedPlace(t.place_id).owner_email, "بطولتك على PLAYNEX كملت", `كل الأماكن في ${t.title} اتحجزت.`);
  res.status(201).json({ success: true });
}));
router.post("/tournaments/:id/leave", customer, wrap((req, res) => {
  const result = db.prepare("DELETE FROM tournament_players WHERE tournament_id=? AND customer_id=? AND tournament_id IN (SELECT id FROM tournaments WHERE starts_at>?)").run(req.params.id, req.session.customerId, Date.now());
  if (!result.changes) fail(409, "ما ينفعش تلغي اشتراكك دلوقتي.");
  res.json({ success: true });
}));

router.get("/owner/tournaments", owner, (req, res) => res.json(db.prepare(`SELECT ${TOURNAMENT} FROM tournaments t WHERE t.place_id=? ORDER BY t.starts_at DESC LIMIT 50`).all(req.session.placeId)
  .map(t => ({ ...t, list: db.prepare("SELECT name,phone FROM tournament_players WHERE tournament_id=? ORDER BY id").all(t.id) }))));
router.post("/owner/tournaments", owner, wrap((req, res) => {
  const b = req.body, title = clean(b.title).slice(0, 80), game = clean(b.game).slice(0, 60), max = Number(b.max_players), time = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clean(b.time));
  if (title.length < 3 || !game) fail(400, "اكتب اسم البطولة واللعبة.");
  if (!isDate(clean(b.date)) || !time) fail(400, "حدد يوم وساعة البطولة.");
  if (!Number.isInteger(max) || max < 2 || max > 256) fail(400, "عدد اللاعبين من 2 لـ 256.");
  const starts = cairoToEpoch(b.date, Number(time[1]) * 60 + Number(time[2]));
  if (starts <= Date.now() || starts > Date.now() + 180 * DAY) fail(400, "الميعاد لازم يكون جاي، وخلال 6 شهور.");
  db.prepare("INSERT INTO tournaments(place_id,title,game,starts_at,fee,prize,max_players) VALUES(?,?,?,?,?,?,?)").run(req.session.placeId, title, game, starts, readPrice(b.fee), clean(b.prize).slice(0, 120), max);
  res.status(201).json({ success: true });
}));
router.delete("/owner/tournaments/:id", owner, wrap((req, res) => {
  const t = db.prepare("SELECT t.*,p.name AS place_name FROM tournaments t JOIN places p ON p.id=t.place_id WHERE t.id=? AND t.place_id=?").get(req.params.id, req.session.placeId) || fail(404, "البطولة غير موجودة.");
  const players = db.prepare("SELECT customer_id FROM tournament_players WHERE tournament_id=?").all(t.id);
  db.prepare("DELETE FROM tournaments WHERE id=?").run(t.id);
  if (t.starts_at > Date.now()) for (const p of players) tellCustomer(p.customer_id, "إلغاء بطولة على PLAYNEX", `بطولة ${t.title} في ${t.place_name} اتلغت.`);
  res.json({ success: true });
}));

// A leading = + - @ would run as a formula in Excel. The BOM makes Excel read the Arabic correctly.
const cell = value => { const s = String(value ?? ""); return `"${(typeof value !== "number" && /^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };
const cairoTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit" });
router.get("/owner/export.csv", owner, (req, res) => {
  const rows = db.prepare("SELECT * FROM play_sessions WHERE place_id=? AND ended_at IS NOT NULL ORDER BY ended_at").all(req.session.placeId);
  const lines = [["اليوم", "الروم", "البداية", "النهاية", "الدقايق", "سعر الساعة", "وقت اللعب", "الطلبات", "المدفوع"],
    ...rows.map(s => [cairoDate(s.started_at), s.room_name, cairoTime.format(s.started_at), cairoTime.format(s.ended_at), Math.ceil((s.ended_at - s.started_at) / 60000), s.hourly_price, s.time_amount, s.items_amount, s.total])];
  res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="playnex-sessions.csv"' }).send("\ufeff" + lines.map(l => l.map(cell).join(",")).join("\r\n"));
});

module.exports = router;

// Tournaments and the sessions export.
const router = require("express").Router();
const db = require("../db");
const { listedPlace } = require("../places");
const { cairoToEpoch, cairoDate, isDate, DAY } = require("../time");
const { tellCustomer } = require("../notify");
const { sendCsv } = require("../csv");
const { clean, normalizePhone, validPhone, readPrice, fail, wrap, limit, owner, customer } = require("../util");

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
  res.locals.placeId = join.immediate(Number(req.params.id), req.session.customerId, name, phone).place_id;
  db.prepare("UPDATE customers SET name=?,phone=? WHERE id=?").run(name, phone, req.session.customerId);
  res.status(201).json({ success: true });
}));
router.post("/tournaments/:id/leave", customer, wrap((req, res) => {
  const result = db.prepare("DELETE FROM tournament_players WHERE tournament_id=? AND customer_id=? AND tournament_id IN (SELECT id FROM tournaments WHERE starts_at>?)").run(req.params.id, req.session.customerId, Date.now());
  if (!result.changes) fail(409, "ما ينفعش تلغي اشتراكك دلوقتي.");
  res.locals.placeId = db.prepare("SELECT place_id FROM tournaments WHERE id=?").get(req.params.id).place_id;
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
  if (t.starts_at > Date.now()) for (const p of players) tellCustomer(p.customer_id, "إلغاء بطولة على قعدة دراعات", `بطولة ${t.title} في ${t.place_name} اتلغت.`);
  res.json({ success: true });
}));

const cairoTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit" });
router.get("/owner/export.csv", owner, (req, res) => {
  const rows = db.prepare("SELECT * FROM play_sessions WHERE place_id=? AND ended_at IS NOT NULL ORDER BY ended_at").all(req.session.placeId);
  const lines = [["اليوم", "الروم", "البداية", "النهاية", "الدقايق", "سعر الساعة", "وقت اللعب", "الطلبات", "المدفوع"],
    ...rows.map(s => [cairoDate(s.started_at), s.room_name, cairoTime.format(s.started_at), cairoTime.format(s.ended_at), Math.ceil((s.ended_at - s.started_at) / 60000), s.hourly_price, s.time_amount, s.items_amount, s.total])];
  sendCsv(res, "2a3det-dera3at-sessions.csv", lines);
});

module.exports = router;

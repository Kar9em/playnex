// Prices that follow the clock, the loyalty hours, and the list of customers.
const router = require("express").Router();
const db = require("../db");
const { rulesOf, overlap } = require("../pricing");
const loyalty = require("../loyalty");
const packages = require("../packages");
const coupons = require("../coupons");
const guests = require("../guests");
const { isDuplicate } = require("../sqlite");
const { nameOf, readPaid, openShift } = require("../shifts");
const { businessDate, isDate } = require("../time");
const { clean, fail, wrap, readNumber, readPrice, owner, team } = require("../util");

const MAX_RULES = 12;
const minute = value => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clean(value)) || fail(400, "حدد الوقت من وإلى."); return Number(m[1]) * 60 + Number(m[2]); };

router.get("/owner/perks", owner, (req, res) => res.json({
  rules: rulesOf(req.session.placeId), loyalty_hours: db.prepare("SELECT loyalty_hours AS n FROM places WHERE id=?").get(req.session.placeId).n, members: loyalty.membersOf(req.session.placeId), packages: packages.listOf(req.session.placeId), sold: packages.soldAt(req.session.placeId), coupons: coupons.listOf(req.session.placeId)
}));
router.get("/owner/guests", owner, (req, res) => res.json(guests.listOf(req.session.placeId)));
router.post("/owner/price-rules", owner, wrap((req, res) => {
  const b = req.body, days = [...new Set((Array.isArray(b.days) ? b.days : []).map(Number))].filter(d => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  const amount = Math.round(readNumber(b.percent, "اكتب النسبة من 1 لـ 200.", { min: 1, max: 200 })), percent = b.way === "less" ? -amount : amount;
  const rule = { name: clean(b.name).slice(0, 40), days, from_minute: minute(b.from), to_minute: minute(b.to), percent };
  if (!rule.name) fail(400, "اكتب اسم للسعر، زي «سعر الصبح».");
  if (!days.length) fail(400, "اختار يوم واحد على الأقل.");
  if (percent <= -100) fail(400, "أقصى تخفيض 99%.");
  const rules = rulesOf(req.session.placeId), clash = rules.find(r => overlap(r, rule));
  if (clash) fail(409, `الوقت ده داخل في «${clash.name}». غيّر الأيام أو الساعات.`);
  if (rules.length >= MAX_RULES) fail(400, `أقصى عدد ${MAX_RULES} أسعار.`);
  db.prepare("INSERT INTO price_rules(place_id,name,days,from_minute,to_minute,percent) VALUES(?,?,?,?,?,?)").run(req.session.placeId, rule.name, days.join(","), rule.from_minute, rule.to_minute, percent);
  res.status(201).json({ success: true });
}));
router.delete("/owner/price-rules/:id", owner, (req, res) => {
  db.prepare("DELETE FROM price_rules WHERE id=? AND place_id=?").run(req.params.id, req.session.placeId);
  res.json({ success: true });
});

router.put("/owner/loyalty", owner, wrap((req, res) => {
  const hours = readNumber(req.body.hours, "اكتب عدد الساعات من 2 لـ 100.", { max: 100 });
  if (!Number.isInteger(hours) || hours === 1) fail(400, "اكتب عدد الساعات من 2 لـ 100.");
  db.prepare("UPDATE places SET loyalty_hours=? WHERE id=?").run(hours, req.session.placeId);
  res.json({ success: true });
}));
const optional = (value, read) => clean(value) === "" ? null : read(value);
router.post("/owner/packages", owner, wrap((req, res) => {
  const b = req.body, name = clean(b.name).slice(0, 40) || fail(400, "اكتب اسم الباقة."), price = readPrice(b.price);
  const hours = optional(b.hours, v => readNumber(v, "اكتب عدد الساعات.", { min: 0.5, max: 1000 })), days = optional(b.days, v => readNumber(v, "اكتب عدد الأيام.", { min: 1, max: 400 }));
  if (hours === null && days === null) fail(400, "اكتب عدد الساعات أو مدة الاشتراك بالأيام.");
  if (days !== null && !Number.isInteger(days)) fail(400, "اكتب عدد الأيام.");
  if (packages.listOf(req.session.placeId).length >= 20) fail(400, "أقصى عدد 20 باقة.");
  db.prepare("INSERT INTO packages(place_id,name,price,hours,days) VALUES(?,?,?,?,?)").run(req.session.placeId, name, price, hours, days);
  res.status(201).json({ success: true });
}));
router.delete("/owner/packages/:id", owner, (req, res) => {
  db.prepare("DELETE FROM packages WHERE id=? AND place_id=?").run(req.params.id, req.session.placeId);
  res.json({ success: true });
});
router.post("/owner/package-sales", team, wrap((req, res) => {
  const { placeId } = req.session, p = db.prepare("SELECT * FROM packages WHERE id=? AND place_id=?").get(Number(req.body.package_id), placeId) || fail(404, "الباقة غير موجودة.");
  const phone = loyalty.readPhone(req.body.phone) || fail(400, "اكتب رقم تليفون العميل. الباقة بتتحسب عليه."), name = clean(req.body.name).slice(0, 60), paid = readPaid(req.body), now = Date.now();
  db.transaction(() => {
    const entry = p.price ? db.prepare("INSERT INTO cash_entries(place_id,kind,category,amount,note,on_date,shift_id) VALUES(?,'income','كروت وعضويات',?,?,?,?)").run(placeId, p.price, `${p.name}، ${name || phone}`.slice(0, 120), businessDate(now), paid === "cash" ? openShift(placeId)?.id ?? null : null).lastInsertRowid : null;
    db.prepare("INSERT INTO package_sales(place_id,name,phone,guest_name,minutes,price,paid_by,by_name,entry_id,sold_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(placeId, p.name, phone, name, p.hours === null ? null : Math.round(p.hours * 60), p.price, paid, nameOf(req), entry, now, packages.expiry(p.days, now));
  })();
  res.status(201).json({ success: true });
}));
router.delete("/owner/package-sales/:id", owner, wrap((req, res) => {
  db.transaction(() => {
    const sale = db.prepare("SELECT * FROM package_sales WHERE id=? AND place_id=?").get(req.params.id, req.session.placeId) || fail(404, "الباقة غير موجودة.");
    if (db.prepare("SELECT 1 FROM play_sessions WHERE package_sale_id=?").get(sale.id)) fail(409, "العميل لعب من الباقة دي، فمينفعش تتحذف.");
    db.prepare("DELETE FROM package_sales WHERE id=?").run(sale.id);
    if (sale.entry_id) db.prepare("DELETE FROM cash_entries WHERE id=?").run(sale.entry_id);
  })();
  res.json({ success: true });
}));

router.post("/owner/coupons", owner, wrap((req, res) => {
  const b = req.body, code = coupons.tidy(b.code), until = clean(b.until), percent = b.kind !== "amount";
  if (!/^[A-Z0-9\u0621-\u064A-]{3,20}$/.test(code)) fail(400, "الكود من 3 لـ 20 حرف أو رقم، من غير رموز.");
  const value = readNumber(b.value, percent ? "النسبة من 1 لـ 100." : "اكتب قيمة الخصم.", { min: 1, max: percent ? 100 : 100000 }), uses = optional(b.max_uses, v => readNumber(v, "اكتب عدد المرات.", { min: 1, max: 100000 }));
  if (until && (!isDate(until) || until < businessDate())) fail(400, "آخر يوم للكود لازم يكون النهارده أو بعده.");
  if (uses !== null && !Number.isInteger(uses)) fail(400, "اكتب عدد المرات.");
  try { db.prepare("INSERT INTO coupons(place_id,code,kind,value,until,max_uses,once) VALUES(?,?,?,?,?,?,?)").run(req.session.placeId, code, percent ? "percent" : "amount", value, until, uses, b.once ? 1 : 0); }
  catch (error) { if (isDuplicate(error)) fail(409, "الكود ده موجود عندك."); throw error; }
  res.status(201).json({ success: true });
}));
router.delete("/owner/coupons/:id", owner, (req, res) => {
  db.prepare("DELETE FROM coupons WHERE id=? AND place_id=?").run(req.params.id, req.session.placeId);
  res.json({ success: true });
});
router.get("/owner/loyalty/lookup", team, wrap((req, res) => res.json(loyalty.lookup(req.session.placeId, loyalty.readPhone(req.query.phone)))));
/** Hours from an old paper card, or a correction. */
router.post("/owner/loyalty/adjust", owner, wrap((req, res) => {
  const phone = loyalty.readPhone(req.body.phone) || fail(400, "اكتب رقم التليفون."), hours = readNumber(req.body.hours, "اكتب عدد الساعات.", { min: 0.5, max: 500 });
  db.transaction(() => {
    const minutes = Math.round(hours * 60) * (req.body.way === "less" ? -1 : 1);
    if (minutes < 0 && loyalty.lookup(req.session.placeId, phone).minutes + minutes < 0) fail(409, "رصيده أقل من كده.");
    loyalty.add(loyalty.member(req.session.placeId, phone, req.body.name).id, "manual", minutes);
  })();
  res.status(201).json({ success: true });
}));

module.exports = router;

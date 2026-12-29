// Prices that follow the clock, and the loyalty hours.
const router = require("express").Router();
const db = require("../db");
const { rulesOf, overlap } = require("../pricing");
const loyalty = require("../loyalty");
const { clean, fail, wrap, readNumber, owner, team } = require("../util");

const MAX_RULES = 12;
const minute = value => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clean(value)) || fail(400, "حدد الوقت من وإلى."); return Number(m[1]) * 60 + Number(m[2]); };

router.get("/owner/perks", owner, (req, res) => res.json({
  rules: rulesOf(req.session.placeId), loyalty_hours: db.prepare("SELECT loyalty_hours AS n FROM places WHERE id=?").get(req.session.placeId).n, members: loyalty.membersOf(req.session.placeId)
}));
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

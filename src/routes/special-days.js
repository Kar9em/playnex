// Dates with their own hours: a holiday, or the nights of Ramadan. Everything that asks when the place is open reads them through src/time.js.
const router = require("express").Router();
const db = require("../db");
const { DAY, addDays, businessDate, isDate, specialDays } = require("../time");
const { clean, fail, wrap, owner } = require("../util");

const MAX_COMING = 12, MAX_LENGTH = 60;
const placeOf = req => db.prepare("SELECT open_minute,special_days FROM places WHERE id=?").get(req.session.placeId);
const save = (req, days) => db.prepare("UPDATE places SET special_days=? WHERE id=?").run(JSON.stringify(days), req.session.placeId);
const minute = value => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clean(value)) || fail(400, "حدد بيفتح ويقفل الساعة كام."); return Number(m[1]) * 60 + Number(m[2]); };

router.post("/owner/special-days", owner, wrap((req, res) => {
  const b = req.body, from = clean(b.from), to = clean(b.to) || from, today = businessDate(), place = placeOf(req), days = specialDays(place);
  if (place.open_minute === null) fail(409, "حدد مواعيد الفتح والقفل العادية الأول.");
  if (!isDate(from) || !isDate(to) || from < today || from > addDays(today, 365)) fail(400, "اختار يوم من النهارده لحد سنة قدام.");
  if (to < from) fail(400, "آخر يوم لازم يكون بعد أول يوم.");
  if ((Date.parse(to) - Date.parse(from)) / DAY >= MAX_LENGTH) fail(400, `أطول فترة ${MAX_LENGTH} يوم.`);
  if (!["closed", "hours"].includes(b.state)) fail(400, "اختار المكان مقفول ولا بمواعيد مختلفة.");
  if (days.some(d => d.from <= to && d.to >= from)) fail(409, "فيه مواعيد خاصة متسجلة في الأيام دي. احذفها الأول.");
  if (days.filter(d => d.to >= today).length >= MAX_COMING) fail(400, `أقصى عدد ${MAX_COMING} مواعيد خاصة جاية.`);
  const open = b.state === "hours";
  days.push({ from, to, open: open ? minute(b.open_time) : null, close: open ? minute(b.close_time) : null, label: clean(b.label).slice(0, 40) });
  save(req, days.sort((x, y) => x.from < y.from ? -1 : 1));
  res.status(201).json({ success: true });
}));
// They never overlap, so the first date names one.
router.delete("/owner/special-days/:from", owner, wrap((req, res) => {
  const days = specialDays(placeOf(req)), rest = days.filter(d => d.from !== req.params.from);
  if (rest.length === days.length) fail(404, "المواعيد دي اتحذفت خلاص.");
  save(req, rest);
  res.json({ success: true });
}));

module.exports = router;

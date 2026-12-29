// Opening and closing the drawer. Staff count it without being told what should be there; the owner sees it all along.
const router = require("express").Router();
const db = require("../db");
const { round, openShift, nameOf, summarize } = require("../shifts");
const { CATEGORIES } = require("./accounts");
const { clean, fail, wrap, readNumber, owner, team } = require("../util");

const readCash = value => round(readNumber(value, "اكتب المبلغ اللي في الدرج.", { max: 10000000 }));
const current = req => {
  const shift = openShift(req.session.placeId) || fail(409, "مفيش وردية مفتوحة.");
  const { staffId } = req.session;
  if (staffId && shift.staff_id !== staffId) fail(403, `الوردية مفتوحة باسم ${shift.name}. هو أو صاحب المكان اللي يقفلها.`);
  return shift;
};
const movesOf = id => db.prepare("SELECT amount,note,by_name,at FROM drawer_moves WHERE shift_id=? ORDER BY id").all(id);

router.get("/owner/shift", team, (req, res) => {
  const { placeId, staffId } = req.session, shift = openShift(placeId);
  const closed = db.prepare("SELECT * FROM shifts WHERE place_id=@placeId AND closed_at IS NOT NULL AND (@staff IS NULL OR staff_id=@staff) ORDER BY id DESC LIMIT 60").all({ placeId, staff: staffId ?? null });
  res.json({
    open: shift ? { id: shift.id, name: shift.name, opened_at: shift.opened_at, opening: shift.opening, mine: !staffId || shift.staff_id === staffId, moves: movesOf(shift.id), summary: staffId ? null : summarize(shift) } : null,
    last: db.prepare("SELECT counted AS n FROM shifts WHERE place_id=? AND closed_at IS NOT NULL ORDER BY id DESC LIMIT 1").get(placeId)?.n ?? null,
    closed: closed.map(s => ({ id: s.id, name: s.name, opened_at: s.opened_at, closed_at: s.closed_at, closed_by: s.closed_by, counted: s.counted, difference: round(s.counted - s.expected), note: s.note, ...(staffId ? {} : { summary: JSON.parse(s.summary), moves: movesOf(s.id) }) })),
    categories: CATEGORIES.expense
  });
});
router.post("/owner/shift/open", team, wrap((req, res) => {
  const { placeId, staffId } = req.session, opening = readCash(req.body.opening);
  const busy = openShift(placeId);
  if (busy) fail(409, `فيه وردية مفتوحة باسم ${busy.name}. اقفلوها الأول.`);
  db.prepare("INSERT INTO shifts(place_id,staff_id,name,opened_at,opening) VALUES(?,?,?,?,?)").run(placeId, staffId ?? null, nameOf(req) || "صاحب المكان", Date.now(), opening);
  res.status(201).json({ success: true });
}));
/** The owner takes money out of the drawer, or adds change to it. */
router.post("/owner/shift/move", owner, wrap((req, res) => {
  const shift = current(req), amount = round(readNumber(req.body.amount, "اكتب مبلغ صحيح.", { min: 0.01 }));
  if (!["in", "out"].includes(req.body.way)) fail(400, "اختار سحب أو إضافة.");
  db.prepare("INSERT INTO drawer_moves(shift_id,amount,note,by_name,at) VALUES(?,?,?,?,?)").run(shift.id, req.body.way === "in" ? amount : -amount, clean(req.body.note).slice(0, 120), "صاحب المكان", Date.now());
  res.status(201).json({ success: true });
}));
router.post("/owner/shift/close", team, wrap((req, res) => {
  const shift = current(req), counted = readCash(req.body.counted), now = Date.now(), summary = summarize(shift, now);
  db.prepare("UPDATE shifts SET closed_at=?,closed_by=?,expected=?,counted=?,note=?,summary=? WHERE id=?").run(now, nameOf(req) || "صاحب المكان", summary.expected, counted, clean(req.body.note).slice(0, 200), JSON.stringify(summary), shift.id);
  res.json({ expected: summary.expected, counted, difference: round(counted - summary.expected) });
}));

module.exports = router;

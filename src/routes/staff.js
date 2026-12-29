// The owner's side of staff accounts. What staff may do is decided route by route: "team" lets them in, "owner" keeps them out.
const router = require("express").Router();
const bcrypt = require("bcryptjs");
const db = require("../db");
const { isDuplicate } = require("../sqlite");
const { usernameTaken } = require("../staff");
const { endStaffSessions } = require("../session-store");
const { clean, fail, wrap, owner } = require("../util");

const MAX_STAFF = 30;
const own = req => db.prepare("SELECT * FROM staff WHERE id=? AND place_id=?").get(req.params.id, req.session.placeId) || fail(404, "الموظف غير موجود.");

function read(b, id = 0) {
  const name = clean(b.name).slice(0, 40), username = clean(b.username).toLowerCase();
  if (name.length < 2) fail(400, "اكتب اسم الموظف.");
  // At least one letter, so it can never be mistaken for a phone number at sign-in.
  if (!/^(?=.*[a-z])[a-z0-9._-]{3,30}$/.test(username)) fail(400, "اسم المستخدم من 3 حروف إنجليزي على الأقل، ومن غير مسافات.");
  if (usernameTaken(username, id)) fail(409, "اسم المستخدم ده مستخدم. جرّب اسم تاني.");
  return { name, username };
}
const readPassword = value => String(value || "").length >= 8 ? bcrypt.hash(String(value), 12) : fail(400, "كلمة المرور 8 أحرف على الأقل.");
const save = action => { try { return action(); } catch (error) { if (isDuplicate(error)) fail(409, "اسم المستخدم ده مستخدم. جرّب اسم تاني."); throw error; } };

router.get("/owner/staff", owner, (req, res) => res.json(db.prepare("SELECT id,name,username FROM staff WHERE place_id=? ORDER BY id").all(req.session.placeId)));
router.post("/owner/staff", owner, wrap(async (req, res) => {
  const { name, username } = read(req.body), hash = await readPassword(req.body.password);
  if (db.prepare("SELECT COUNT(*) AS n FROM staff WHERE place_id=?").get(req.session.placeId).n >= MAX_STAFF) fail(400, `أقصى عدد ${MAX_STAFF} موظف.`);
  save(() => db.prepare("INSERT INTO staff(place_id,name,username,password_hash,created_at) VALUES(?,?,?,?,?)").run(req.session.placeId, name, username, hash, Date.now()));
  res.status(201).json({ success: true });
}));
router.put("/owner/staff/:id", owner, wrap(async (req, res) => {
  const staff = own(req), { name, username } = read(req.body, staff.id), hash = req.body.password ? await readPassword(req.body.password) : staff.password_hash;
  save(() => db.prepare("UPDATE staff SET name=?,username=?,password_hash=? WHERE id=?").run(name, username, hash, staff.id));
  if (req.body.password) endStaffSessions(staff.id);
  res.json({ success: true });
}));
router.delete("/owner/staff/:id", owner, wrap((req, res) => {
  const staff = own(req);
  db.prepare("DELETE FROM staff WHERE id=?").run(staff.id);
  endStaffSessions(staff.id);
  res.json({ success: true });
}));

module.exports = router;

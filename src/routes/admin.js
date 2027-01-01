const router = require("express").Router();
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const db = require("../db");
const { isDuplicate } = require("../sqlite");
const { VISITED } = require("../places");
const { DESK } = require("../bookings");
const { staffNamed } = require("../staff");
const { decide } = require("./business");
const { startAnalysis, analysisOf } = require("../ai");
const { analysisUpload, removeFile, UPLOAD_DIR, EVIDENCE_DIR } = require("../uploads");
const { endOwnerSessions } = require("../session-store");
const u = require("../util");
const { clean, fail, wrap, admin } = u;

router.post("/login", wrap(async (req, res) => {
  const email = clean(req.body.email || req.body.username).toLowerCase(), key = u.loginKey(req, "admin:" + email);
  u.checkLogin(key);
  const row = db.prepare("SELECT * FROM admins WHERE lower(email)=?").get(email);
  if (!row || !await bcrypt.compare(String(req.body.password || ""), row.password_hash)) { u.loginFailed(key); fail(401, "بيانات الإدارة غير صحيحة"); }
  u.loginSucceeded(key);
  await u.signIn(req, u.adminIdentity(row.id));
  res.json({ success: true });
}));
router.post("/logout", (req, res) => u.signOut(req, res, ["adminId", "adminUntil"], () => res.json({ success: true })));

router.use(admin);
router.get("/overview", (_req, res) => res.json(db.prepare(`SELECT
  (SELECT COUNT(*) FROM places p JOIN business_applications b ON b.place_id=p.id AND b.status='approved' WHERE p.suspended=0) AS live,
  (SELECT COUNT(*) FROM business_applications WHERE status IN ('pending_review','needs_review')) AS waiting,
  (SELECT COUNT(*) FROM contact_requests WHERE done=0) AS requests,
  (SELECT COUNT(*) FROM customers WHERE contact<>'${DESK}') AS customers,
  (SELECT COUNT(*) FROM bookings WHERE created_at>?) AS bookings_week`).get(Date.now() - 7 * 86400000)));

router.get("/places", (_req, res) => res.json(db.prepare(`SELECT p.id,p.name,p.type,p.username,p.email,p.phone,p.governorate,p.area,p.suspended,p.created_at,b.status AS verification,
  (SELECT COUNT(*) FROM rooms WHERE place_id=p.id) AS rooms,(SELECT COUNT(*) FROM bookings WHERE place_id=p.id) AS bookings
  FROM places p LEFT JOIN business_applications b ON b.place_id=p.id ORDER BY p.id DESC`).all()));

const duplicate = error => { if (isDuplicate(error)) fail(409, "اسم المستخدم أو البريد أو الهاتف مستخدم بالفعل."); throw error; };
function readPlace(b, old = {}) {
  const value = (key, tidy = clean) => b[key] === undefined ? old[key] ?? "" : tidy(b[key]);
  const place = { name: value("name"), type: value("type"), username: value("username").toLowerCase(), email: value("email").toLowerCase() || null, phone: value("phone", u.normalizePhone), secondary_phone: value("secondary_phone", u.normalizePhone), address: value("address") };
  if (place.name.length < 2 || !["playstation", "cafe"].includes(place.type) || place.username.length < 3 || !u.validPhone(place.phone) || (place.email && !u.validEmail(place.email))) fail(400, "راجع الاسم والنوع واسم المستخدم والبريد ورقم الهاتف.");
  if (b.password ? String(b.password).length < 8 : !old.id) fail(400, "كلمة المرور 8 أحرف على الأقل.");
  if (staffNamed(place.username)) fail(409, "اسم المستخدم أو البريد أو الهاتف مستخدم بالفعل.");
  return place;
}
router.post("/places", wrap(async (req, res) => {
  const place = readPlace(req.body), password_hash = await bcrypt.hash(String(req.body.password), 12);
  try {
    const id = db.transaction(() => {
      const id = db.prepare("INSERT INTO places(name,type,username,email,phone,secondary_phone,address,password_hash) VALUES(@name,@type,@username,@email,@phone,@secondary_phone,@address,@password_hash)").run({ ...place, password_hash }).lastInsertRowid;
      if (req.body.approve) db.prepare("INSERT INTO business_applications(place_id,business_email,phone,address,status,admin_note) VALUES(?,?,?,?,'approved','أضافته الإدارة مباشرة')").run(id, place.email || "", place.phone, place.address);
      return id;
    })();
    res.status(201).json({ id });
  } catch (error) { duplicate(error); }
}));
router.put("/places/:id", wrap(async (req, res) => {
  const old = db.prepare("SELECT * FROM places WHERE id=?").get(req.params.id) || fail(404, "المكان غير موجود.");
  const place = readPlace(req.body, old), password_hash = req.body.password ? await bcrypt.hash(String(req.body.password), 12) : old.password_hash;
  const suspended = req.body.suspended === undefined ? old.suspended : req.body.suspended ? 1 : 0;
  try {
    db.prepare("UPDATE places SET name=@name,type=@type,username=@username,email=@email,phone=@phone,secondary_phone=@secondary_phone,address=@address,password_hash=@password_hash,suspended=@suspended WHERE id=@id")
      .run({ ...place, password_hash, suspended, id: old.id });
  } catch (error) { duplicate(error); }
  if (req.body.password) endOwnerSessions(old.id);
  res.json({ success: true });
}));
router.delete("/places/:id", wrap((req, res) => {
  const place = db.prepare("SELECT id,logo FROM places WHERE id=?").get(req.params.id) || fail(404, "المكان غير موجود.");
  const photos = db.prepare("SELECT url FROM place_photos WHERE place_id=?").all(place.id);
  const evidence = JSON.parse(db.prepare("SELECT evidence_json FROM business_applications WHERE place_id=?").get(place.id)?.evidence_json || "[]");
  db.prepare("DELETE FROM places WHERE id=?").run(place.id);
  endOwnerSessions(place.id);
  for (const file of [place.logo, ...photos.map(p => p.url)]) removeFile(UPLOAD_DIR, file);
  for (const file of evidence) removeFile(EVIDENCE_DIR, file);
  res.json({ success: true });
}));

router.get("/business-applications", (_req, res) => res.json(db.prepare(`SELECT b.id,b.business_email,b.phone,b.address,b.maps_url,b.social_url,b.description,b.evidence_json,b.status,b.ai_score,b.ai_result,b.admin_note,b.updated_at,
  p.name AS place_name,p.username FROM business_applications b JOIN places p ON p.id=b.place_id ORDER BY b.status IN ('pending_review','needs_review') DESC,b.updated_at DESC`).all()
  .map(({ evidence_json, ai_result, ...row }) => ({ ...row, evidence: JSON.parse(evidence_json || "[]").map(f => "/api/admin/evidence/" + path.basename(f)), analysis: analysisOf(row.id), ai_result: ai_result ? JSON.parse(ai_result) : null }))));
router.get("/evidence/:file", (req, res) => {
  const file = path.join(EVIDENCE_DIR, path.basename(req.params.file));
  if (!/\.(png|jpe?g|webp)$/i.test(file) || !fs.existsSync(file)) return res.status(404).json({ error: "الصورة غير موجودة." });
  res.set("Cache-Control", "private, no-store").sendFile(file);
});
router.post("/business-applications/:id/analyze", analysisUpload, wrap((req, res) => {
  const id = Number(req.params.id);
  if (!db.prepare("SELECT 1 FROM business_applications WHERE id=?").get(id)) fail(404, "طلب التوثيق غير موجود.");
  const photos = (req.files || []).map(file => ({ mime: "image/jpeg", data: file.buffer }));
  startAnalysis(id, photos.length ? photos : undefined);
  res.status(202).json({ success: true });
}));
router.get("/business-applications/:id/analysis", (req, res) => res.json(analysisOf(Number(req.params.id)) || { state: "done" }));
router.post("/business-applications/:id/decision", wrap((req, res) => {
  if (!["approved", "rejected", "needs_review"].includes(req.body.status)) fail(400, "قرار غير صالح.");
  decide(Number(req.params.id), req.body.status, clean(req.body.note).slice(0, 1000));
  res.json({ success: true });
}));

router.get("/reviews", (_req, res) => res.json(db.prepare(`SELECT r.id,r.author,r.rating,r.comment,r.created_at,r.reply,${VISITED},p.name AS place_name FROM reviews r JOIN places p ON p.id=r.place_id ORDER BY r.id DESC LIMIT 100`).all()));
router.delete("/reviews/:id", (req, res) => { db.prepare("DELETE FROM reviews WHERE id=?").run(req.params.id); res.json({ success: true }); });

module.exports = router;

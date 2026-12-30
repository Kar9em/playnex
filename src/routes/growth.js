// Pausa's own sponsors, and what people send to Pausa itself: job applications and offers to sponsor it.
const router = require("express").Router();
const db = require("../db");
const mail = require("../mail");
const config = require("../config");
const { listSponsors } = require("../sponsors");
const { logoUpload, saveImages, removeFile, UPLOAD_DIR } = require("../uploads");
const { clean, fail, wrap, limit, admin, normalizePhone, validPhone, validEmail, validLink } = require("../util");

const WORDS = { job: "طلب وظيفة", sponsor: "طلب رعاية" };
// The mail account also sends the sign-in codes and has a daily limit, so requests bring at most one email in three hours.
const QUIET = 3 * 3600000;
let told = 0;
function tellAdmin(kind) {
  if (Date.now() - told < QUIET) return;
  told = Date.now();
  mail.notify(config.adminEmail, `${WORDS[kind]} جديد على Pausa`, "التفاصيل في صفحة الإدارة، تبويب «الوظائف والرعاية». لو وصلت طلبات تانية قريب، هتلاقيها هناك من غير إيميل جديد.");
}

router.get("/sponsors", (_req, res) => res.json(listSponsors()));
router.post("/requests", limit("requests", 5, 3600000), wrap((req, res) => {
  const b = req.body, read = (key, max) => clean(b[key]).slice(0, max);
  const row = { kind: b.kind, name: read("name", 80), phone: normalizePhone(b.phone), email: read("email", 120).toLowerCase(), subject: read("subject", 80), area: read("area", 80), body: read("body", 1500), link: read("link", 300), at: Date.now() };
  if (!Object.hasOwn(WORDS, row.kind)) fail(400, "طلب غير صالح.");
  if (row.name.length < 2) fail(400, "اكتب الاسم.");
  if (!validPhone(row.phone)) fail(400, "اكتب رقم تليفون صحيح.");
  if (row.email && !validEmail(row.email)) fail(400, "اكتب بريد صحيح.");
  if (row.kind === "job" && row.subject.length < 2) fail(400, "اكتب الوظيفة اللي عايزها.");
  if (row.body.length < 5) fail(400, row.kind === "job" ? "اكتب نبذة عن خبرتك." : "اكتب تفاصيل الرعاية.");
  if (row.link && !validLink(row.link)) fail(400, "الرابط لازم يبدأ بـ https://");
  db.prepare("INSERT INTO contact_requests(kind,name,phone,email,subject,area,body,link,created_at) VALUES(@kind,@name,@phone,@email,@subject,@area,@body,@link,@at)").run(row);
  tellAdmin(row.kind);
  res.status(201).json({ success: true });
}));

router.get("/admin/requests", admin, (_req, res) => res.json(db.prepare("SELECT * FROM contact_requests ORDER BY done,id DESC LIMIT 300").all()));
router.put("/admin/requests/:id", admin, wrap((req, res) => {
  if (!db.prepare("UPDATE contact_requests SET done=? WHERE id=?").run(req.body.done ? 1 : 0, req.params.id).changes) fail(404, "الطلب غير موجود.");
  res.json({ success: true });
}));
router.delete("/admin/requests/:id", admin, (req, res) => { db.prepare("DELETE FROM contact_requests WHERE id=?").run(req.params.id); res.json({ success: true }); });

router.get("/admin/sponsors", admin, (_req, res) => res.json(db.prepare("SELECT * FROM sponsors ORDER BY main DESC,id").all()));
function saveSponsor(req, res) {
  const old = req.params.id ? db.prepare("SELECT * FROM sponsors WHERE id=?").get(req.params.id) || fail(404, "الراعي غير موجود.") : null;
  const b = req.body, row = { name: clean(b.name).slice(0, 60), about: clean(b.about).slice(0, 140), url: clean(b.url).slice(0, 300), main: b.main === "true" ? 1 : 0, hidden: b.hidden === "true" ? 1 : 0 };
  if (row.name.length < 2) fail(400, "اكتب اسم الراعي.");
  if (row.url && !validLink(row.url)) fail(400, "الرابط لازم يبدأ بـ https://");
  const file = req.file && `/uploads/${saveImages([req.file], UPLOAD_DIR, "sponsor")[0]}`;
  const logo = file || old?.logo || fail(400, "ارفع لوجو الراعي.");
  if (old) db.prepare("UPDATE sponsors SET name=@name,about=@about,url=@url,main=@main,hidden=@hidden,logo=@logo WHERE id=@id").run({ ...row, logo, id: old.id });
  else db.prepare("INSERT INTO sponsors(name,about,url,main,hidden,logo) VALUES(@name,@about,@url,@main,@hidden,@logo)").run({ ...row, logo });
  if (old && file) removeFile(UPLOAD_DIR, old.logo);
  res.status(old ? 200 : 201).json({ success: true });
}
router.post("/admin/sponsors", admin, logoUpload, wrap(saveSponsor));
router.put("/admin/sponsors/:id", admin, logoUpload, wrap(saveSponsor));
router.delete("/admin/sponsors/:id", admin, wrap((req, res) => {
  const old = db.prepare("SELECT logo FROM sponsors WHERE id=?").get(req.params.id) || fail(404, "الراعي غير موجود.");
  db.prepare("DELETE FROM sponsors WHERE id=?").run(req.params.id);
  removeFile(UPLOAD_DIR, old.logo);
  res.json({ success: true });
}));

module.exports = router;

const crypto = require("crypto");
const express = require("express");
const router = express.Router();
const db = require("../db");
const config = require("../config");
const { roomsOf } = require("../places");
const { startAnalysis } = require("../ai");
const { sendCode, checkCode } = require("../codes");
const mail = require("../mail");
const { evidenceUpload, saveImages, removeFile, EVIDENCE_DIR } = require("../uploads");
const { clean, validEmail, validPhone, normalizePhone, validLink, hash, escapeHtml, fail, wrap, limit, owner } = require("../util");

/** The one place a decision is recorded. It also voids any email link still open for the application. */
function decide(id, status, note) {
  const row = db.prepare("SELECT b.status,p.name,p.email FROM business_applications b JOIN places p ON p.id=b.place_id WHERE b.id=?").get(id) || fail(404, "طلب التوثيق غير موجود.");
  db.prepare("UPDATE business_applications SET status=?,admin_note=?,decision_token_hash=NULL,decision_token_expires=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(status, note, id);
  if (status === row.status) return;
  if (status === "approved") mail.notify(row.email, "تم توثيق مكانك على قعدة دراعات", `تم اعتماد ${row.name} وبقى ظاهر للعملاء على قعدة دراعات.`);
  if (status === "rejected") mail.notify(row.email, "تحديث طلبك على قعدة دراعات", `لم تتم الموافقة على طلب ${row.name}.${note ? " السبب: " + note : ""} تقدر تعدّل بياناتك وتقدّم تاني.`);
}

const verifiedEmail = placeId => db.prepare("SELECT verified_email FROM places WHERE id=?").get(placeId)?.verified_email;
router.get("/application", owner, (req, res) => {
  const row = db.prepare("SELECT business_email,phone,address,maps_url,social_url,description,status,admin_note,updated_at FROM business_applications WHERE place_id=?").get(req.session.placeId);
  res.json({ application: row || null, verifiedEmail: verifiedEmail(req.session.placeId) || null });
});
router.post("/request-email-code", owner, limit("otp", 20, 3600000), wrap(async (req, res) => {
  const email = clean(req.body.email).toLowerCase();
  if (!validEmail(email)) fail(400, "اكتب بريد إلكتروني صحيحاً.");
  res.json({ success: true, ...await sendCode(`business:${req.session.placeId}:`, email) });
}));
router.post("/verify-email-code", owner, wrap((req, res) => {
  const email = clean(req.body.email).toLowerCase();
  checkCode(`business:${req.session.placeId}:`, email, clean(req.body.code));
  db.prepare("UPDATE places SET verified_email=? WHERE id=?").run(email, req.session.placeId);
  res.json({ success: true, message: "تم تأكيد البريد." });
}));

async function tellAdmin(id) {
  const ai = config.geminiKey ? await startAnalysis(id) : null;
  if (!mail.configured || !config.adminEmail) return console.warn("Admin decision email not sent: email or ADMIN_EMAIL is not configured.");
  const row = db.prepare("SELECT b.*,p.name AS place_name,p.type FROM business_applications b JOIN places p ON p.id=b.place_id WHERE b.id=?").get(id);
  if (!row || !["pending_review", "needs_review"].includes(row.status)) return;
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare("UPDATE business_applications SET decision_token_hash=?,decision_token_expires=? WHERE id=?").run(hash(token), Date.now() + 48 * 3600000, id);
  const link = decision => `${config.appBaseUrl}/api/business/decision?token=${token}&decision=${decision}`;
  const aiText = ai ? `${ai.recommendation} | ${ai.score}/100 | ${ai.summary}` : "غير متاح، يلزم فحص يدوي.";
  const facts = [["المكان", row.place_name], ["النوع", row.type === "cafe" ? "كافيه" : "مركز بلايستيشن"], ["البريد", row.business_email], ["الهاتف", row.phone], ["العنوان", row.address], ["تقييم Gemini المساعد", aiText]];
  const button = (label, url, color) => `<a href="${url}" style="display:inline-block;padding:12px 26px;background:${color};color:#fff;text-decoration:none;border-radius:9px;font-weight:bold;margin:8px 0 8px 8px">${label}</a>`;
  await mail.send({
    to: config.adminEmail, subject: `قعدة دراعات: طلب توثيق جديد - ${row.place_name.replace(/[\r\n]/g, " ")}`,
    text: `${facts.map(f => f.join(": ")).join("\n")}\nاعتماد: ${link("approved")}\nرفض: ${link("rejected")}`,
    html: mail.layout(`${facts.map(([k, v]) => `<p style="margin:4px 0">${k}: ${escapeHtml(v)}</p>`).join("")}<p>الصور في صفحة الإدارة: ${escapeHtml(config.appBaseUrl)}/admin</p>${button("YES — اعتماد", link("approved"), "#16805a")}${button("NO — رفض", link("rejected"), "#a8324a")}<p style="font-size:12px">الروابط صالحة 48 ساعة وتستخدم مرة واحدة.</p>`)
  });
}

router.post("/apply", owner, limit("apply", 10, 3600000), evidenceUpload, wrap((req, res) => {
  const b = req.body, id = req.session.placeId, files = req.files || [];
  const email = clean(b.business_email).toLowerCase(), phone = normalizePhone(b.phone), address = clean(b.address).slice(0, 300);
  const maps = clean(b.maps_url), social = clean(b.social_url), description = clean(b.description).slice(0, 1200);
  if (!validEmail(email) || !validPhone(phone) || address.length < 5) fail(400, "اكتب بريد محل صحيح ورقم هاتف وعنواناً واضحاً.");
  if (verifiedEmail(id) !== email) fail(400, "أكد بريد المحل الأول بالرمز.");
  for (const link of [maps, social]) if (link && !validLink(link)) fail(400, "الروابط يجب أن تبدأ بـ https://");
  const old = db.prepare("SELECT id,status,evidence_json FROM business_applications WHERE place_id=?").get(id);
  if (old?.status === "approved") fail(409, "هذا المكان موثّق بالفعل.");
  const place = db.prepare("SELECT logo,open_minute,opening_hours FROM places WHERE id=?").get(id);
  const missing = [
    !place.logo && "اللوجو", place.open_minute === null && !place.opening_hours && "مواعيد العمل", !roomsOf(id).length && "روم واحدة على الأقل",
    !files.length && "صورة حقيقية للمكان", description.length < 10 && "وصف من 10 أحرف على الأقل"
  ].filter(Boolean);
  if (missing.length) fail(400, `ناقص قبل الإرسال: ${missing.join("، ")}.`);
  const evidence = JSON.stringify(saveImages(files, EVIDENCE_DIR, "evidence"));
  const row = db.prepare(`INSERT INTO business_applications(place_id,business_email,phone,address,maps_url,social_url,description,evidence_json,email_verified)
    VALUES(?,?,?,?,?,?,?,?,1) ON CONFLICT(place_id) DO UPDATE SET business_email=excluded.business_email,phone=excluded.phone,address=excluded.address,maps_url=excluded.maps_url,
    social_url=excluded.social_url,description=excluded.description,evidence_json=excluded.evidence_json,email_verified=1,status='pending_review',ai_score=NULL,ai_result=NULL,admin_note='',
    decision_token_hash=NULL,decision_token_expires=NULL,updated_at=CURRENT_TIMESTAMP RETURNING id`).get(id, email, phone, address, maps, social, description, evidence);
  if (old) for (const name of JSON.parse(old.evidence_json)) removeFile(EVIDENCE_DIR, name);
  // The AI opinion and the admin email can take a minute; the owner doesn't wait for them.
  tellAdmin(row.id).catch(error => console.error("Admin email:", error.message));
  res.status(201).json({ success: true, message: "وصلنا طلبك. مكانك هيظهر للعملاء بعد موافقة الإدارة." });
}));

const page = body => `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>قعدة دراعات</title><link rel="stylesheet" href="/style.css"></head><body><main class="wrap narrow"><section class="panel">${body}</section></main></body></html>`;
function byToken(input) {
  const token = clean(input.token), decision = input.decision;
  if (!/^[a-f0-9]{64}$/i.test(token) || !["approved", "rejected"].includes(decision)) return { error: "رابط قرار غير صالح." };
  const row = db.prepare("SELECT b.id,p.name FROM business_applications b JOIN places p ON p.id=b.place_id WHERE decision_token_hash=? AND decision_token_expires>?").get(hash(token), Date.now());
  return row ? { row, token, decision } : { error: "انتهت صلاحية رابط القرار أو تم استخدامه." };
}
router.get("/decision", (req, res) => {
  const { error, row, token, decision } = byToken(req.query);
  if (error) return res.status(410).send(page(`<h1>${error}</h1><a class="btn" href="/admin">صفحة الإدارة</a>`));
  const label = decision === "approved" ? "اعتماد" : "رفض";
  res.send(page(`<h1>${label} ${escapeHtml(row.name)}؟</h1><form method="POST" action="/api/business/decision"><input type="hidden" name="token" value="${token}"><input type="hidden" name="decision" value="${decision}"><button class="btn ${decision === "approved" ? "good" : "bad"}">تأكيد ال${label}</button></form>`));
});
router.post("/decision", express.urlencoded({ extended: false }), (req, res) => {
  const { error, row, decision } = byToken(req.body);
  if (error) return res.status(410).send(page(`<h1>${error}</h1>`));
  decide(row.id, decision, "");
  res.send(page(`<h1>${decision === "approved" ? "تم اعتماد" : "تم رفض"} ${escapeHtml(row.name)}</h1>`));
});

module.exports = { router, decide };

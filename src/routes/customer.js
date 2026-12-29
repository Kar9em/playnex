const router = require("express").Router();
const db = require("../db");
const { listedPlace } = require("../places");
const bookings = require("../bookings");
const push = require("../push");
const waitlist = require("../waitlist");
const packages = require("../packages");
const { ofCustomer } = require("../loyalty");
const { sendCode, checkCode } = require("../codes");
const { tellOwner } = require("../notify");
const google = require("../google");
const { clean, validEmail, validPhone, normalizePhone, fail, wrap, limit, signIn, customer } = require("../util");

function readEmail(value) {
  const email = clean(value).toLowerCase();
  return validEmail(email) ? email : fail(400, "اكتب بريد إلكتروني صحيح.");
}
// Accounts from earlier versions may hold a mixed-case email.
const findCustomer = contact => db.prepare("SELECT * FROM customers WHERE lower(contact)=? ORDER BY contact=? DESC").get(contact, contact);
const profile = c => ({ id: c.id, contact: c.contact, contact_type: c.contact_type, name: c.name, phone: c.phone || (c.contact_type === "phone" ? c.contact : "") });

async function enter(req, res, email, name = "") {
  if (!findCustomer(email)) db.prepare("INSERT INTO customers(contact,contact_type,name) VALUES(?,'email',?)").run(email, name);
  const account = findCustomer(email);
  await signIn(req, { customerId: account.id });
  res.json({ success: true, customer: profile(account) });
}
router.post("/request-code", limit("otp", 20, 3600000), wrap(async (req, res) =>
  res.json({ success: true, ...await sendCode("customer:", readEmail(req.body.contact)) })));
router.post("/verify-code", limit("otp-check", 60, 3600000), wrap(async (req, res) => {
  const email = readEmail(req.body.contact);
  checkCode("customer:", email, clean(req.body.code));
  await enter(req, res, email);
}));
router.post("/google", limit("otp-check", 60, 3600000), wrap(async (req, res) => {
  if (!google.CLIENT_ID) fail(404, "غير موجود");
  const { email, name } = await google.verify(req.body.credential);
  await enter(req, res, email, name);
}));

router.use(customer);
router.get("/me", (req, res) => {
  const account = db.prepare("SELECT * FROM customers WHERE id=?").get(req.session.customerId);
  if (!account) return res.status(401).json({ error: "سجّل دخول العميل أولاً" });
  res.json({ customer: profile(account) });
});

router.get("/conversations", (req, res) => res.json(db.prepare(`SELECT c.id,c.place_id,p.name AS place_name,
  (SELECT body FROM messages WHERE conversation_id=c.id ORDER BY id DESC LIMIT 1) AS last_message,
  (SELECT COUNT(*) FROM messages WHERE conversation_id=c.id AND sender_type='owner' AND read_at IS NULL) AS unread
  FROM conversations c JOIN places p ON p.id=c.place_id WHERE c.customer_id=?
  ORDER BY COALESCE((SELECT MAX(id) FROM messages WHERE conversation_id=c.id),0) DESC,c.id DESC`).all(req.session.customerId)));
router.post("/conversations", wrap((req, res) => {
  const place = listedPlace(req.body.placeId) || fail(404, "المكان غير متاح للمراسلة.");
  db.prepare("INSERT OR IGNORE INTO conversations(customer_id,place_id) VALUES(?,?)").run(req.session.customerId, place.id);
  res.json(db.prepare("SELECT id FROM conversations WHERE customer_id=? AND place_id=?").get(req.session.customerId, place.id));
}));

router.get("/loyalty", (req, res) => res.json({ points: ofCustomer(req.session.customerId), packages: packages.ofCustomer(req.session.customerId) }));
router.get("/bookings", (req, res) => res.json(db.prepare(`SELECT b.id,b.code,b.place_id,p.name AS place_name,b.room_name,b.start_at,b.end_at,b.price,b.mode,b.status,b.group_id,
  (b.status='completed' AND NOT EXISTS(SELECT 1 FROM reviews r WHERE r.place_id=b.place_id AND r.customer_id=b.customer_id)) AS can_review
  FROM bookings b JOIN places p ON p.id=b.place_id WHERE b.customer_id=? ORDER BY b.start_at DESC LIMIT 100`).all(req.session.customerId)));
router.post("/bookings", limit("booking", 30, 3600000), wrap((req, res) => {
  const place = listedPlace(req.body.placeId) || fail(404, "المكان غير موجود.");
  if (!place.booking_enabled) fail(409, "المكان ده مش بيستقبل حجوزات من الموقع دلوقتي.");
  const name = clean(req.body.name).slice(0, 60), phone = normalizePhone(req.body.phone);
  if (name.length < 2 || !validPhone(phone)) fail(400, "اكتب اسمك ورقم تليفون صحيح عشان المكان يقدر يوصلك.");
  const made = bookings.create.immediate(place, req.session.customerId, req.body, { name, phone, note: clean(req.body.note).slice(0, 300), code: clean(req.body.coupon) });
  db.prepare("UPDATE customers SET name=?,phone=? WHERE id=?").run(name, phone, req.session.customerId);
  tellOwner(place.id, "طلب حجز جديد على Pausa", `طلب حجز جديد في ${place.name}: ${made.map(b => b.room_name).join(" و")} باسم ${name}. افتح لوحة التحكم للتأكيد أو الرفض.`);
  res.status(201).json({ code: made[0].code, start_at: made[0].start_at, price: made.reduce((n, b) => n + b.price, 0), rooms: made.length });
}));
router.post("/bookings/:id/cancel", wrap((req, res) => {
  // One room, or the whole group when asked.
  const gone = db.prepare(`UPDATE bookings SET status='cancelled' WHERE customer_id=@customer AND status IN ('pending','confirmed') AND start_at>@now AND (id=@id OR (@all=1 AND group_id=(SELECT group_id FROM bookings WHERE id=@id AND customer_id=@customer))) RETURNING room_name,code`).all({ id: Number(req.params.id), customer: req.session.customerId, now: Date.now(), all: req.body?.all ? 1 : 0 });
  if (!gone.length) fail(409, "الحجز ده ما ينفعش يتلغي دلوقتي.");
  const row = db.prepare("SELECT b.*,p.name FROM bookings b JOIN places p ON p.id=b.place_id WHERE b.id=?").get(req.params.id);
  res.locals.placeId = row.place_id;
  tellOwner(row.place_id, "إلغاء حجز على Pausa", `العميل ${row.customer_name} لغى حجز ${gone.map(b => `${b.room_name} (كود ${b.code})`).join(" و")} في ${row.name}.`);
  res.json({ success: true });
}));

router.get("/push", (_req, res) => res.json({ key: push.publicKey }));
router.post("/push", wrap((req, res) => { push.subscribe(req.session.customerId, req.body); res.status(201).json({ success: true }); }));
router.post("/push/remove", (req, res) => { push.unsubscribe(req.session.customerId, req.body.endpoint); res.json({ success: true }); });

router.get("/favorites", (req, res) => res.json(db.prepare("SELECT place_id FROM favorites WHERE customer_id=?").all(req.session.customerId).map(f => f.place_id)));
router.put("/favorites/:place", wrap((req, res) => {
  const place = listedPlace(req.params.place) || fail(404, "المكان غير موجود.");
  db.prepare("INSERT OR IGNORE INTO favorites(customer_id,place_id) VALUES(?,?)").run(req.session.customerId, place.id);
  res.json({ success: true });
}));
router.delete("/favorites/:place", (req, res) => { db.prepare("DELETE FROM favorites WHERE customer_id=? AND place_id=?").run(req.session.customerId, req.params.place); res.json({ success: true }); });

router.get("/waitlist", (req, res) => res.json(waitlist.waitingOf(req.session.customerId)));
router.post("/waitlist", limit("booking", 30, 3600000), wrap((req, res) => {
  const place = listedPlace(req.body.placeId) || fail(404, "المكان غير موجود.");
  if (!place.booking_enabled) fail(409, "المكان ده مش بيستقبل حجوزات من الموقع دلوقتي.");
  waitlist.join(place, req.session.customerId, req.body);
  res.status(201).json({ success: true });
}));
router.delete("/waitlist/:id", (req, res) => { db.prepare("DELETE FROM waitlist WHERE id=? AND customer_id=?").run(req.params.id, req.session.customerId); res.json({ success: true }); });

router.post("/reviews", limit("review", 20, 3600000), wrap((req, res) => {
  const rating = Number(req.body.rating), author = clean(req.body.name).split(/\s+/)[0].slice(0, 30);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) fail(400, "اختار تقييم من 1 لـ 5.");
  if (author.length < 2) fail(400, "اكتب اسمك عشان يظهر مع التقييم.");
  const place = listedPlace(req.body.placeId) || fail(404, "المكان غير موجود.");
  db.prepare("INSERT INTO reviews(place_id,customer_id,author,rating,comment,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(place_id,customer_id) DO UPDATE SET rating=excluded.rating,comment=excluded.comment,created_at=excluded.created_at")
    .run(place.id, req.session.customerId, author, rating, clean(req.body.comment).slice(0, 600), Date.now());
  res.status(201).json({ success: true });
}));

module.exports = router;

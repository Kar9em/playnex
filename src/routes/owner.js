const router = require("express").Router();
const bcrypt = require("bcryptjs");
const db = require("../db");
const { isDuplicate } = require("../sqlite");
const { GOVERNORATES, CONSOLES, ROOM_FIELDS, rateOf, ownerPlace } = require("../places");
const { HOLDING, bookableDays, slots, readRequest, take } = require("../bookings");
const { MINUTE, DAY, isDate, businessDate } = require("../time");
const { sendCode, checkCode } = require("../codes");
const { tellCustomer, ownerSeen } = require("../notify");
const { logoUpload, photoUpload, saveImages, removeFile, UPLOAD_DIR } = require("../uploads");
const { sell, takeBack, lowStock } = require("../stock");
const { waitingAt } = require("./table");
const { rulesOf, rates, charge } = require("../pricing");
const loyalty = require("../loyalty");
const packages = require("../packages");
const care = require("../care");
const coupons = require("../coupons");
const { push } = require("../push");
const { REMIND } = require("../waitlist");
const { addDebt } = require("../debts");
const { incomeSince } = require("../reports");
const { staffNamed } = require("../staff");
const { nameOf, readPaid, openShift } = require("../shifts");
const { endOwnerSessions } = require("../session-store");
const u = require("../util");
const { clean, fail, wrap, limit, owner, team } = u;

const MAX_PHOTOS = 8;

router.post("/owner/register", limit("register", 10, 3600000), wrap(async (req, res) => {
  const b = req.body, name = clean(b.name), username = clean(b.username).toLowerCase(), email = clean(b.email).toLowerCase(), phone = u.normalizePhone(b.phone), password = String(b.password || "");
  if (name.length < 2 || !["playstation", "cafe"].includes(b.type) || username.length < 3 || !u.validEmail(email) || !u.validPhone(phone) || password.length < 8) {
    fail(400, "أكمل البيانات بشكل صحيح. كلمة المرور 8 أحرف على الأقل.");
  }
  if (staffNamed(username)) fail(409, "اسم المستخدم أو البريد أو الهاتف مستخدم بالفعل.");
  let id;
  try {
    id = Number(db.prepare("INSERT INTO places(name,type,username,email,phone,password_hash) VALUES(?,?,?,?,?,?)").run(name, b.type, username, email, phone, await bcrypt.hash(password, 12)).lastInsertRowid);
  } catch (error) {
    if (isDuplicate(error)) fail(409, "اسم المستخدم أو البريد أو الهاتف مستخدم بالفعل.");
    throw error;
  }
  await u.signIn(req, { placeId: id });
  res.status(201).json(ownerPlace(id));
}));

/** The place as the person signed in may see it. Staff also get who they are. */
function mine(req) {
  const place = ownerPlace(req.session.placeId), { staffId } = req.session;
  if (!place || !staffId) return place;
  const staff = db.prepare("SELECT id,name FROM staff WHERE id=?").get(staffId);
  if (!staff) return null;
  const { email: _email, verified_email: _verified, username: _username, ...rest } = place;
  return { ...rest, staff };
}
router.post("/login", wrap(async (req, res) => {
  const identity = clean(req.body.username).toLowerCase(), key = u.loginKey(req, identity);
  u.checkLogin(key);
  const place = db.prepare("SELECT id,password_hash FROM places WHERE lower(username)=? OR lower(email)=? OR phone=?").get(identity, identity, u.normalizePhone(identity));
  const staff = place ? null : staffNamed(identity), account = place || staff;
  if (!account || !await bcrypt.compare(String(req.body.password || ""), account.password_hash)) { u.loginFailed(key); fail(401, "بيانات الدخول غير صحيحة"); }
  u.loginSucceeded(key);
  await u.signIn(req, staff ? { placeId: staff.place_id, staffId: staff.id } : { placeId: place.id });
  res.json(mine(req));
}));

router.post("/owner/forgot", limit("otp", 20, 3600000), wrap(async (req, res) => {
  const email = clean(req.body.email).toLowerCase();
  if (!u.validEmail(email)) fail(400, "اكتب البريد المسجل بيه المكان.");
  const known = db.prepare("SELECT 1 FROM places WHERE lower(email)=?").get(email);
  // The answer is the same either way, so this form can't reveal who has an account.
  const delivery = known ? await sendCode("reset:", email) : {};
  res.json({ success: true, ...delivery, message: "لو البريد ده مسجل عندنا، هيوصلك عليه رمز خلال دقيقة." });
}));
router.post("/owner/reset", limit("otp-check", 60, 3600000), wrap(async (req, res) => {
  const email = clean(req.body.email).toLowerCase(), password = String(req.body.password || "");
  if (password.length < 8) fail(400, "كلمة المرور 8 أحرف على الأقل.");
  checkCode("reset:", email, clean(req.body.code));
  const place = db.prepare("SELECT id FROM places WHERE lower(email)=?").get(email) || fail(400, "الرمز منتهي أو غير موجود. اطلب رمزاً جديداً.");
  db.prepare("UPDATE places SET password_hash=?,verified_email=? WHERE id=?").run(await bcrypt.hash(password, 12), email, place.id);
  endOwnerSessions(place.id);
  res.json({ success: true, message: "تم تغيير كلمة المرور. سجّل دخولك بيها." });
}));

router.get("/me", team, wrap((req, res) => res.json(mine(req) || fail(401, "سجّل الدخول أولاً"))));

const minuteOfDay = value => {
  if (!clean(value)) return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clean(value)) || fail(400, "مواعيد العمل غير صحيحة.");
  return Number(m[1]) * 60 + Number(m[2]);
};
router.put("/place", owner, wrap((req, res) => {
  const b = req.body, id = req.session.placeId, now = ownerPlace(id);
  const name = clean(b.name).slice(0, 80), phone = u.normalizePhone(b.phone), secondary = u.normalizePhone(b.secondary_phone);
  if (name.length < 2) fail(400, "الاسم قصير");
  if (now.verification === "approved" && name !== now.name) fail(409, "المكان موثّق بالاسم ده. لتغييره تواصل مع إدارة Pausa.");
  if (!u.validPhone(phone)) fail(400, "رقم الهاتف الأساسي إجباري ويجب أن يكون صحيحاً");
  if (secondary && !u.validPhone(secondary)) fail(400, "رقم الهاتف الإضافي غير صحيح");
  if (clean(b.governorate) && !GOVERNORATES.includes(b.governorate)) fail(400, "اختار المحافظة من القائمة.");
  for (const link of [b.maps_url, b.social_url]) if (clean(link) && !u.validLink(clean(link))) fail(400, "الروابط يجب أن تبدأ بـ https://");
  const open = minuteOfDay(b.open_time), close = minuteOfDay(b.close_time);
  if ((open === null) !== (close === null)) fail(400, "حدد ميعاد الفتح والقفل مع بعض.");
  const closed = (Array.isArray(b.closed_days) ? b.closed_days : []).map(Number).filter(d => d >= 0 && d <= 6);
  if (closed.length > 6) fail(400, "لازم المكان يفتح يوم واحد على الأقل.");
  try {
    db.prepare("UPDATE places SET name=?,phone=?,secondary_phone=?,governorate=?,area=?,address=?,description=?,opening_hours=?,open_minute=?,close_minute=?,closed_days=?,booking_enabled=?,maps_url=?,social_url=? WHERE id=?")
      .run(name, phone, secondary, clean(b.governorate), clean(b.area).slice(0, 60), clean(b.address).slice(0, 300), clean(b.description).slice(0, 1200), clean(b.opening_hours).slice(0, 200),
        open, close, closed.join(","), b.booking_enabled ? 1 : 0, clean(b.maps_url), clean(b.social_url), id);
  } catch (error) {
    if (isDuplicate(error)) fail(409, "رقم الهاتف مستخدم في حساب تاني.");
    throw error;
  }
  res.json(ownerPlace(id));
}));
router.put("/owner/offer", owner, wrap((req, res) => {
  const text = clean(req.body.offer).slice(0, 140), until = clean(req.body.offer_until);
  if (text && until && (!isDate(until) || until < businessDate())) fail(400, "آخر يوم للعرض لازم يكون النهارده أو بعده.");
  db.prepare("UPDATE places SET offer=?,offer_until=? WHERE id=?").run(text, text ? until : "", req.session.placeId);
  res.json({ success: true });
}));
/** Read by the owner's phone while standing at the place. */
router.put("/owner/location", owner, wrap((req, res) => {
  const lat = Number(req.body.lat), lng = Number(req.body.lng);
  if (!(lat >= 21 && lat <= 32.5 && lng >= 24 && lng <= 37.5)) fail(400, "الموقع ده بره مصر. افتح الـ GPS وحاول تاني من المكان نفسه.");
  db.prepare("UPDATE places SET lat=?,lng=? WHERE id=?").run(lat, lng, req.session.placeId);
  res.json({ success: true });
}));
router.post("/place/logo", owner, logoUpload, wrap((req, res) => {
  if (!req.file) fail(400, "اختر صورة PNG أو JPG أو WEBP أقل من 2MB");
  const [file] = saveImages([req.file], UPLOAD_DIR, "logo");
  const old = db.prepare("SELECT logo FROM places WHERE id=?").get(req.session.placeId).logo;
  db.prepare("UPDATE places SET logo=? WHERE id=?").run("/uploads/" + file, req.session.placeId);
  removeFile(UPLOAD_DIR, old);
  res.json({ logo: "/uploads/" + file });
}));
router.post("/place/photos", owner, photoUpload, wrap((req, res) => {
  const id = req.session.placeId, files = req.files || [];
  if (!files.length) fail(400, "اختار صورة واحدة على الأقل.");
  if (db.prepare("SELECT COUNT(*) AS n FROM place_photos WHERE place_id=?").get(id).n + files.length > MAX_PHOTOS) fail(400, `أقصى عدد ${MAX_PHOTOS} صور للمكان.`);
  for (const file of saveImages(files, UPLOAD_DIR, "photo")) db.prepare("INSERT INTO place_photos(place_id,url) VALUES(?,?)").run(id, "/uploads/" + file);
  res.status(201).json(ownerPlace(id).photos);
}));
router.delete("/place/photos/:id", owner, wrap((req, res) => {
  const row = db.prepare("DELETE FROM place_photos WHERE id=? AND place_id=? RETURNING url").get(req.params.id, req.session.placeId) || fail(404, "الصورة غير موجودة.");
  removeFile(UPLOAD_DIR, row.url);
  res.json({ success: true });
}));

const ownRoom = req => db.prepare("SELECT * FROM rooms WHERE id=? AND place_id=?").get(req.params.id, req.session.placeId) || fail(404, "الروم غير موجودة");
const openSession = roomId => db.prepare("SELECT * FROM play_sessions WHERE room_id=? AND ended_at IS NULL").get(roomId);
function readRoom(input, base) {
  const room = { ...base, ...Object.fromEntries(["name", "hourly_price", "multi_price", "status", "console_type", "controllers"].filter(k => input[k] !== undefined).map(k => [k, input[k]])) };
  room.name = clean(room.name).slice(0, 60); room.controllers = Number(room.controllers);
  room.hourly_price = clean(room.hourly_price) === "" ? NaN : Number(room.hourly_price);
  room.multi_price = clean(room.multi_price) === "" ? null : Number(room.multi_price);
  if (room.multi_price !== null && !(room.multi_price >= 0 && room.multi_price <= 100000)) fail(400, "سعر المالتي غير صحيح.");
  if (!room.name || !Number.isFinite(room.hourly_price) || room.hourly_price < 0 || !["available", "occupied"].includes(room.status) ||
    !CONSOLES.includes(room.console_type) || !Number.isInteger(room.controllers) || room.controllers < 1 || room.controllers > 8) fail(400, "بيانات الروم غير صحيحة");
  return room;
}
router.post("/rooms", owner, wrap((req, res) => {
  const r = readRoom(req.body, { status: "available", console_type: "PS5", controllers: 2 });
  const id = db.prepare("INSERT INTO rooms(place_id,name,console_type,controllers,hourly_price,multi_price,status) VALUES(?,?,?,?,?,?,?)").run(req.session.placeId, r.name, r.console_type, r.controllers, r.hourly_price, r.multi_price, r.status).lastInsertRowid;
  res.status(201).json(db.prepare(`SELECT ${ROOM_FIELDS} FROM rooms WHERE id=?`).get(id));
}));
router.put("/rooms/:id", team, wrap((req, res) => {
  const old = ownRoom(req), r = readRoom(req.session.staffId ? { status: req.body.status } : req.body, old); // staff only mark a room busy or free
  if (r.status === "available" && openSession(old.id)) fail(409, "الروم فيها جلسة شغالة. انهي الجلسة الأول.");
  db.prepare("UPDATE rooms SET name=?,console_type=?,controllers=?,hourly_price=?,multi_price=?,status=? WHERE id=?").run(r.name, r.console_type, r.controllers, r.hourly_price, r.multi_price, r.status, old.id);
  res.json(db.prepare(`SELECT ${ROOM_FIELDS} FROM rooms WHERE id=?`).get(old.id));
}));
router.delete("/rooms/:id", owner, wrap((req, res) => {
  const room = ownRoom(req);
  if (openSession(room.id)) fail(409, "الروم فيها جلسة شغالة. انهي الجلسة الأول.");
  if (db.prepare(`SELECT 1 FROM bookings WHERE room_id=@id AND end_at>@now AND ${HOLDING}`).get({ id: room.id, now: Date.now() })) fail(409, "الروم عليها حجوزات جاية. الغي الحجوزات الأول.");
  db.prepare("DELETE FROM rooms WHERE id=?").run(room.id);
  res.json({ success: true });
}));

const itemsOf = sessionId => db.prepare("SELECT id,name,price,qty FROM session_items WHERE session_id=? ORDER BY id").all(sessionId);
const rulesIn = session => JSON.parse(session.rules || "[]"), sinceOf = session => session.rate_since ?? session.started_at;
function bill(session, now = Date.now()) {
  const minutes = Math.max(1, Math.ceil((now - session.started_at) / MINUTE));
  const current = session.rate_since === null ? minutes : Math.max(0, Math.ceil((now - session.rate_since) / MINUTE)), since = sinceOf(session);
  const time = Math.round(session.carried + charge(rulesIn(session), session.hourly_price, since, since + current * MINUTE));
  const items = itemsOf(session.id).reduce((sum, item) => sum + item.price * item.qty, 0);
  return { minutes, time_amount: time, items_amount: items, total: time + items };
}
const BOOKING_FIELDS = "id,code,room_id,room_name,customer_name,customer_phone,start_at,end_at,price,mode,note,status,group_id,by_place";
/** Everything the daily board shows, in one request that the page repeats. */
router.get("/owner/board", team, (req, res) => {
  const place = req.session.placeId, now = Date.now();
  ownerSeen(place);
  const sessions = db.prepare("SELECT s.id,s.room_id,s.booking_id,s.hourly_price,s.mode,s.carried,s.rate_since,s.planned_minutes,s.started_at,s.rules,b.customer_name,b.customer_phone,(SELECT code FROM coupons WHERE id=b.coupon_id) AS coupon FROM play_sessions s LEFT JOIN bookings b ON b.id=s.booking_id WHERE s.place_id=? AND s.ended_at IS NULL").all(place)
    .map(({ rules, ...s }) => ({ ...s, rates: rates(JSON.parse(rules || "[]"), s.hourly_price, sinceOf(s), now + DAY) })), rules = rulesOf(place);
  const out = care.outOf(place), shift = openShift(place), staff = Boolean(req.session.staffId);
  res.json({
    now, shift: shift ? { name: shift.name, opened_at: shift.opened_at } : null, orders: waitingAt(place), packages: packages.listOf(place), care: care.waiting(place),
    rooms: db.prepare(`SELECT ${ROOM_FIELDS} FROM rooms WHERE place_id=? ORDER BY id`).all(place).map(room => {
      const session = sessions.find(s => s.room_id === room.id);
      const [today] = rates(rules, room.hourly_price, now, now + 1);
      return { ...room, out: out.get(room.id) || null, now: today.name ? { name: today.name, single: today.price, multi: room.multi_price === null ? null : rates(rules, room.multi_price, now, now + 1)[0].price } : null, session: session ? { ...session, items: itemsOf(session.id) } : null };
    }),
    bookings: db.prepare(`SELECT ${BOOKING_FIELDS} FROM bookings WHERE place_id=? AND status IN ('pending','confirmed') AND end_at>? ORDER BY start_at LIMIT 200`).all(place, now - DAY),
    ...(staff ? {} : { complaints: db.prepare("SELECT COUNT(*) AS n FROM complaints WHERE place_id=? AND status='new'").get(place).n, today: incomeSince(place, now, 1), week: incomeSince(place, now, 7) }), low_stock: lowStock(place),
    unread: db.prepare("SELECT COUNT(*) AS n FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.place_id=? AND m.sender_type='customer' AND m.read_at IS NULL").get(place).n
  });
});
router.get("/owner/history", owner, (req, res) => res.json({
  bookings: db.prepare(`SELECT ${BOOKING_FIELDS} FROM bookings WHERE place_id=? AND status NOT IN ('pending','confirmed') ORDER BY start_at DESC LIMIT 50`).all(req.session.placeId),
  sessions: db.prepare("SELECT id,room_name,started_at,ended_at,time_amount,items_amount,total,by_name FROM play_sessions WHERE place_id=? AND ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 50").all(req.session.placeId)
}));

const modeIn = (room, mode) => mode === "multi" && room.multi_price !== null ? "multi" : "single";
const start = db.transaction((placeId, room, booking, planned, mode) => {
  if (openSession(room.id)) fail(409, "الروم فيها جلسة شغالة بالفعل.");
  if (care.isOut(room.id)) fail(409, "الروم خارج الخدمة. رجّعها من «الصيانة» الأول.");
  db.prepare("INSERT INTO play_sessions(place_id,room_id,room_name,booking_id,hourly_price,mode,planned_minutes,started_at,rules) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(placeId, room.id, room.name, booking?.id ?? null, rateOf(room, mode), modeIn(room, mode), planned, Date.now(), JSON.stringify(rulesOf(placeId)));
  db.prepare("UPDATE rooms SET status='occupied' WHERE id=?").run(room.id);
});
router.post("/rooms/:id/session", team, wrap((req, res) => {
  const room = ownRoom(req), planned = req.body.planned_minutes ? Number(req.body.planned_minutes) : null;
  if (planned !== null && (!Number.isInteger(planned) || planned < 15 || planned > 1440)) fail(400, "مدة الجلسة غير صحيحة.");
  start.immediate(req.session.placeId, room, null, planned, req.body.mode);
  res.status(201).json({ success: true });
}));

const liveSession = req => db.prepare("SELECT * FROM play_sessions WHERE id=? AND place_id=? AND ended_at IS NULL").get(req.params.id, req.session.placeId) || fail(404, "الجلسة غير موجودة أو انتهت.");
router.get("/sessions/:id/bill", team, wrap((req, res) => res.json(bill(liveSession(req)))));
/** What a free loyalty hour takes off: an hour at the current price, or all the play time when it is less. 0 where the place gives none. */
function giftValue(session, now = Date.now()) {
  if (!db.prepare("SELECT loyalty_hours AS n FROM places WHERE id=?").get(session.place_id).n) return 0;
  return Math.min(bill(session, now).time_amount, Math.round(rates(rulesIn(session), session.hourly_price, now, now + 1)[0].price));
}
/** The bill once this customer's gift, package and coupon are taken off. A gift and a package don't combine. */
function quote(session, { guest_phone, gift, package: saleId, coupon }, now = Date.now()) {
  const due = bill(session, now), phone = loyalty.readPhone(guest_phone), owned = phone ? packages.active(session.place_id, phone, now) : [], sale = saleId ? owned.find(p => p.id === Number(saleId)) || fail(409, "الباقة دي خلصت أو مش على الرقم ده.") : null;
  if (gift && sale) fail(400, "اختار الساعة الهدية أو الباقة، مش الاتنين.");
  const covers = p => p.left === null ? due.minutes : Math.min(due.minutes, p.left), worth = p => Math.round(due.time_amount * covers(p) / due.minutes);
  const taken = { gift: gift ? giftValue(session, now) : 0, package_minutes: sale ? covers(sale) : 0, package_value: sale ? worth(sale) : 0 };
  const left = due.total - taken.gift - taken.package_value, found = clean(coupon) ? coupons.find(session.place_id, coupon, phone, session.booking_id ?? 0) : null;
  const coupon_off = found ? coupons.off(found, left) : 0;
  return { ...due, ...taken, phone, sale, coupon_id: found?.id ?? null, coupon_off, total: left - coupon_off, offers: { loyalty: phone ? loyalty.lookup(session.place_id, phone) : null, gift_value: giftValue(session, now), packages: owned.map(p => ({ ...p, value: worth(p) })) } };
}
router.post("/sessions/:id/quote", team, wrap((req, res) => {
  const session = liveSession(req), { sale: _sale, coupon_id: _coupon, ...answer } = quote(session, req.body);
  res.json(answer);
}));
/** From now on the session is charged as this room and mode; what was played so far keeps its price. */
function changeRate(session, room, mode, now = Date.now()) {
  const carried = session.carried + charge(rulesIn(session), session.hourly_price, sinceOf(session), now);
  db.prepare("UPDATE play_sessions SET room_id=?,room_name=?,mode=?,hourly_price=?,carried=?,rate_since=? WHERE id=?").run(room.id, room.name, modeIn(room, mode), rateOf(room, mode), carried, now, session.id);
}
router.post("/sessions/:id/mode", team, wrap((req, res) => {
  const session = liveSession(req), { mode } = req.body, room = db.prepare("SELECT * FROM rooms WHERE id=?").get(session.room_id);
  if (!["single", "multi"].includes(mode) || (mode === "multi" && room.multi_price === null)) fail(400, "الروم دي ملهاش سعر مالتي.");
  if (mode !== session.mode) changeRate(session, room, mode);
  res.json({ success: true });
}));
router.post("/sessions/:id/move", team, wrap((req, res) => {
  db.transaction(() => {
    const session = liveSession(req), room = db.prepare("SELECT * FROM rooms WHERE id=? AND place_id=?").get(Number(req.body.room_id), req.session.placeId) || fail(404, "الروم غير موجودة");
    if (room.id === session.room_id || room.status !== "available" || openSession(room.id) || care.isOut(room.id)) fail(409, "الروم دي مش فاضية. اختار روم تانية.");
    changeRate(session, room, session.mode);
    db.prepare("UPDATE rooms SET status='available' WHERE id=?").run(session.room_id);
    db.prepare("UPDATE rooms SET status='occupied' WHERE id=?").run(room.id);
  }).immediate();
  res.json({ success: true });
}));
router.post("/sessions/:id/time", team, wrap((req, res) => {
  const session = liveSession(req), add = Number(req.body.minutes);
  if (session.planned_minutes === null) fail(409, "الجلسة وقتها مفتوح أصلاً.");
  if (clean(req.body.minutes) !== "" && (!Number.isInteger(add) || add < 15 || session.planned_minutes + add > 1440)) fail(400, "مدة الجلسة غير صحيحة.");
  db.prepare("UPDATE play_sessions SET planned_minutes=? WHERE id=?").run(clean(req.body.minutes) === "" ? null : session.planned_minutes + add, session.id);
  res.json({ success: true });
}));
router.post("/sessions/:id/items", team, wrap((req, res) => {
  const session = liveSession(req);
  db.transaction(() => {
    const line = sell(req.session.placeId, req.body);
    db.prepare("INSERT INTO session_items(session_id,item_id,name,price,qty,unit_cost,stocked) VALUES(@sessionId,@item_id,@name,@price,@qty,@unit_cost,@stocked)").run({ sessionId: session.id, ...line });
  })();
  res.status(201).json({ success: true });
}));
router.delete("/sessions/:id/items/:item", team, wrap((req, res) => {
  const session = liveSession(req);
  db.transaction(() => {
    const line = db.prepare("DELETE FROM session_items WHERE id=? AND session_id=? RETURNING *").get(req.params.item, session.id);
    if (line) takeBack(req.session.placeId, line);
  })();
  res.json({ success: true });
}));
router.post("/sessions/:id/end", team, wrap((req, res) => {
  const session = liveSession(req), now = Date.now(), due = quote(session, req.body, now), { phone } = due;
  const total = clean(req.body.total) === "" ? due.total : Number(req.body.total);
  if (!(total >= 0 && total <= 1000000)) fail(400, "المبلغ غير صحيح.");
  const debt = req.body.on_debt ? u.readNumber(req.body.debt, "اكتب المبلغ اللي على الحساب.", { min: 0.01 }) : 0;
  const paid = readPaid(req.body);
  if (debt > total) fail(400, "اللي على الحساب أكبر من حساب الجلسة.");
  db.transaction(() => {
    if (debt) addDebt(req.session.placeId, { name: req.body.debt_name, phone: req.body.debt_phone, amount: debt, kind: "session", note: session.room_name });
    db.prepare("UPDATE play_sessions SET ended_at=?,time_amount=?,items_amount=?,total=?,debt=?,paid_by=?,by_name=?,guest_phone=?,gift=?,package_sale_id=?,package_minutes=?,package_value=?,coupon_id=?,coupon_off=? WHERE id=?").run(now, due.time_amount, due.items_amount, total, debt, paid, nameOf(req), phone, due.gift, due.sale?.id ?? null, due.package_minutes, due.package_value, due.coupon_id, due.coupon_off, session.id);
    loyalty.record(session, { phone, name: req.body.guest_name, minutes: due.minutes, gift: Boolean(req.body.gift) });
    db.prepare("UPDATE rooms SET status='available' WHERE id=?").run(session.room_id);
    if (session.booking_id) db.prepare("UPDATE bookings SET status='completed' WHERE id=?").run(session.booking_id);
  })();
  res.json({ minutes: due.minutes, time_amount: due.time_amount, items_amount: due.items_amount, total });
}));
/** What the customer is sent on WhatsApp. Staff only reach the last day's sessions, not the history. */
router.get("/sessions/:id/receipt", team, wrap((req, res) => {
  const s = db.prepare("SELECT s.*,b.customer_name,b.customer_phone,(SELECT code FROM coupons WHERE id=s.coupon_id) AS coupon,(SELECT name FROM package_sales WHERE id=s.package_sale_id) AS package FROM play_sessions s LEFT JOIN bookings b ON b.id=s.booking_id WHERE s.id=? AND s.place_id=? AND s.ended_at>?").get(req.params.id, req.session.placeId, req.session.staffId ? Date.now() - DAY : 0) || fail(404, "الجلسة غير موجودة.");
  const phone = s.guest_phone || s.customer_phone || "";
  res.json({
    room_name: s.room_name, started_at: s.started_at, ended_at: s.ended_at, time_amount: s.time_amount, items: itemsOf(s.id), gift: s.gift, package: s.package, package_value: s.package_value, coupon: s.coupon, coupon_off: s.coupon_off, total: s.total, debt: s.debt,
    phone, name: s.customer_name || "", loyalty: phone ? loyalty.lookup(s.place_id, loyalty.localPhone(phone)) : null
  });
}));

/** The times a place can still give to someone who calls. Works before the place is approved and with booking from the site turned off. */
const callable = req => {
  const place = db.prepare("SELECT * FROM places WHERE id=?").get(req.session.placeId);
  return place.open_minute === null || place.close_minute === null ? fail(409, "حدد مواعيد الفتح والقفل من «بيانات المكان» الأول.") : place;
};
router.get("/owner/slots", team, wrap((req, res) => {
  const place = callable(req);
  if (!req.query.date) return res.json({ days: bookableDays(place).filter(d => d.open).map(d => d.date) });
  const { room, date, hours } = readRequest(place, req.query);
  res.json({ slots: slots(place, room, date, hours) });
}));
router.post("/owner/bookings", team, wrap((req, res) => {
  const place = callable(req), name = clean(req.body.name).slice(0, 60), phone = u.normalizePhone(req.body.phone);
  if (name.length < 2 || !u.validPhone(phone)) fail(400, "اكتب اسم العميل ورقم تليفون صحيح.");
  const booking = take.immediate(place, req.body, { name, phone, note: clean(req.body.note).slice(0, 300) });
  res.status(201).json({ id: booking.id, code: booking.code, price: booking.price });
}));

const NEXT = { confirm: ["pending", "confirmed"], reject: ["pending", "rejected"], cancel: ["confirmed", "cancelled"], complete: ["confirmed", "completed"], no_show: ["confirmed", "no_show"] };
router.post("/owner/bookings/:id/:action", team, wrap((req, res) => {
  const { action } = req.params, now = Date.now();
  const booking = db.prepare("SELECT * FROM bookings WHERE id=? AND place_id=?").get(req.params.id, req.session.placeId) || fail(404, "الحجز غير موجود.");
  const live = db.prepare("SELECT 1 FROM play_sessions WHERE booking_id=? AND ended_at IS NULL").get(booking.id);
  if (live) fail(409, "الحجز ده ليه جلسة شغالة.");
  if (action === "start") {
    if (booking.status !== "confirmed") fail(409, "أكد الحجز الأول.");
    const room = db.prepare("SELECT * FROM rooms WHERE id=?").get(booking.room_id) || fail(404, "الروم غير موجودة");
    start.immediate(req.session.placeId, room, booking, Math.round((booking.end_at - booking.start_at) / MINUTE), booking.mode);
    return res.json({ success: true });
  }
  const [from, to] = (Object.hasOwn(NEXT, action) && NEXT[action]) || fail(400, "إجراء غير صالح.");
  if (booking.status !== from) fail(409, "حالة الحجز اتغيرت. حدّث الصفحة.");
  if (action === "confirm" && booking.start_at <= now) fail(409, "ميعاد الحجز عدى.");
  if (["complete", "no_show"].includes(action) && booking.start_at > now) fail(409, "ميعاد الحجز لسه ما جاش.");
  // A group is answered as one. After that each room goes its own way.
  const answered = booking.group_id && from === "pending" ? db.prepare("UPDATE bookings SET status=? WHERE group_id=? AND place_id=? AND status='pending' RETURNING id,room_name,code").all(to, booking.group_id, booking.place_id) : db.prepare("UPDATE bookings SET status=? WHERE id=? RETURNING id,room_name,code").all(to, booking.id);
  // The customer sees every answer in their account and on their phone. Only losing a confirmed booking is worth an email too.
  const place = db.prepare("SELECT name FROM places WHERE id=?").get(booking.place_id);
  if (action === "confirm") {
    if (booking.start_at - now < REMIND * 1.25) for (const { id } of answered) db.prepare("UPDATE bookings SET reminded=1 WHERE id=?").run(id); // this news is reminder enough
    push(booking.customer_id, "حجزك اتأكد", `${place.name} وافق على حجزك: ${answered.map(b => `${b.room_name}، كود ${b.code}`).join(". ")}.`);
  }
  if (action === "reject") push(booking.customer_id, "المكان رفض طلب الحجز", `${place.name} مش هيقدر يستقبلك في الميعاد ده. جرّب ميعاد تاني.`, `/place/${booking.place_id}`);
  if (action === "cancel") {
    tellCustomer(booking.customer_id, "حجزك على Pausa اتلغى", `حجزك في ${place.name} (${booking.room_name}، كود ${booking.code}) اتلغى من المكان.`);
  }
  res.json({ success: true });
}));

router.get("/owner/conversations", team, (req, res) => res.json(db.prepare(`SELECT c.id,COALESCE(NULLIF(cu.name,''),cu.contact) AS customer_name,
  (SELECT body FROM messages WHERE conversation_id=c.id ORDER BY id DESC LIMIT 1) AS last_message,
  (SELECT COUNT(*) FROM messages WHERE conversation_id=c.id AND sender_type='customer' AND read_at IS NULL) AS unread
  FROM conversations c JOIN customers cu ON cu.id=c.customer_id WHERE c.place_id=?
  ORDER BY COALESCE((SELECT MAX(id) FROM messages WHERE conversation_id=c.id),0) DESC`).all(req.session.placeId)));

module.exports = router;
